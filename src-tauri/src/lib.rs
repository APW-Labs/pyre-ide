use std::{
    collections::HashMap,
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

mod agent;
mod lang_engine;
mod projects;
mod python_env;
mod terminal;
mod workspace;

pub(crate) fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    cmd
}

use pyre_python_engine::{
    self, InterpreterMetadata,
    venv::{VenvManager, VenvMetadata},
};

#[derive(Clone, Serialize)]
struct PythonExitPayload {
    pid: u32,
    exit_code: Option<i32>,
}

#[derive(Default)]
struct ProcessRegistry {
    kill_senders: Arc<Mutex<HashMap<u32, oneshot::Sender<()>>>>,
    stdin_senders: Arc<Mutex<HashMap<u32, mpsc::UnboundedSender<String>>>>,
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[tauri::command]
async fn test_pyre_engine() -> Result<Vec<InterpreterMetadata>, String> {
    let workspace_root = std::env::current_dir().unwrap_or_default();
    let interpreters =
        pyre_python_engine::interpreter::InterpreterScanner::discover_all(&workspace_root).await;
    Ok(interpreters)
}

#[tauri::command]
async fn create_venv_command(
    project_path: String,
    venv_name: String,
) -> Result<VenvMetadata, String> {
    let root = PathBuf::from(project_path);

    let metadata = VenvManager::create_venv(&root, &venv_name, None)
        .await
        .map_err(|e| e.to_string())?;

    Ok(metadata)
}

#[tauri::command]
async fn run_python_script_command(
    app: AppHandle,
    registry: State<'_, ProcessRegistry>,
    python_path: String,
    script_path: String,
) -> Result<u32, String> {
    let py_path = PathBuf::from(&python_path);
    let scr_path = PathBuf::from(&script_path);

    let mut cmd = command(&py_path);
    cmd.arg("-u")
        .arg(&scr_path)
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    if let Some(parent) = scr_path.parent() {
        if parent.is_dir() {
            cmd.current_dir(parent);
        }
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn Python process ({}): {}", python_path, e))?;

    let pid = child
        .id()
        .ok_or_else(|| "Failed to acquire child process ID".to_string())?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to attach stdin pipe".to_string())?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to attach stdout pipe".to_string())?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to attach stderr pipe".to_string())?;

    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();
    let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();

    {
        let mut kills = registry.kill_senders.lock().unwrap_or_else(|e| e.into_inner());
        kills.insert(pid, kill_tx);
        let mut stdins = registry.stdin_senders.lock().unwrap_or_else(|e| e.into_inner());
        stdins.insert(pid, stdin_tx);
    }

    // Pump user input to Python's stdin
    tokio::spawn(async move {
        while let Some(line) = stdin_rx.recv().await {
            if stdin.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            if stdin.flush().await.is_err() {
                break;
            }
        }
    });

    // Pump stdout in raw chunks so prompts like `input("Name: ")` appear immediately
    let app_out = app.clone();
    let out_task = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        loop {
            match stdout.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let chunk = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let _ = app_out.emit("python-stdout", chunk);
                }
            }
        }
    });

    // Pump stderr in raw chunks
    let app_err = app.clone();
    let err_task = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        loop {
            match stderr.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let chunk = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let _ = app_err.emit("python-stderr", chunk);
                }
            }
        }
    });

    let kill_cleanup = registry.kill_senders.clone();
    let stdin_cleanup = registry.stdin_senders.clone();

    tokio::spawn(async move {
        let mut killed = false;
        let exit_code = tokio::select! {
            _ = &mut kill_rx => {
                killed = true;
                let _ = child.kill().await;
                let _ = child.wait().await;
                None
            }
            res = tokio::time::timeout(Duration::from_secs(600), child.wait()) => {
                match res {
                    Ok(Ok(status)) => status.code(),
                    _ => {
                        let _ = child.kill().await;
                        None
                    }
                }
            }
        };

        let _ = tokio::time::timeout(Duration::from_millis(250), out_task).await;
        let _ = tokio::time::timeout(Duration::from_millis(250), err_task).await;

        {
            let mut kills = kill_cleanup.lock().unwrap_or_else(|e| e.into_inner());
            kills.remove(&pid);
            let mut stdins = stdin_cleanup.lock().unwrap_or_else(|e| e.into_inner());
            stdins.remove(&pid);
        }

        let _ = app.emit(
            "python-exit",
            PythonExitPayload {
                pid,
                exit_code: if killed { None } else { exit_code },
            },
        );
    });

    Ok(pid)
}

#[tauri::command]
async fn send_python_input_command(
    registry: State<'_, ProcessRegistry>,
    pid: u32,
    input: String,
) -> Result<(), String> {
    let sender = {
        let map = registry
            .stdin_senders
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        map.get(&pid).cloned()
    };

    if let Some(tx) = sender {
        let payload = if input.ends_with('\n') {
            input
        } else {
            format!("{}\n", input)
        };
        tx.send(payload)
            .map_err(|_| "Process stdin channel is closed".to_string())?;
        Ok(())
    } else {
        Err(format!("No active process accepting input for PID {}", pid))
    }
}

#[tauri::command]
async fn stop_python_script_command(
    registry: State<'_, ProcessRegistry>,
    pid: u32,
) -> Result<(), String> {
    let sender = {
        let mut map = registry
            .kill_senders
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        map.remove(&pid)
    };

    {
        let mut stdins = registry
            .stdin_senders
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        stdins.remove(&pid);
    }

    if let Some(tx) = sender {
        let _ = tx.send(());
        Ok(())
    } else {
        Err(format!("No active process found with PID {}", pid))
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(ProcessRegistry::default())
        .manage(terminal::TerminalRegistry::default())
        .manage(agent::AgentState::default())
        .invoke_handler(tauri::generate_handler![
            greet,
            test_pyre_engine,
            create_venv_command,
            run_python_script_command,
            send_python_input_command,
            stop_python_script_command,
            workspace::get_initial_workspace,
            workspace::list_directory,
            workspace::list_project_files,
            workspace::read_file_content,
            workspace::write_file_content,
            workspace::create_file_or_dir,
            workspace::rename_path,
            workspace::delete_path,
            workspace::search_in_project,
            workspace::get_git_status,
            workspace::pick_folder_dialog,
            workspace::pick_save_path,
            lang_engine::analyze_python_runtime,
            python_env::discover_python_interpreters,
            python_env::create_venv_advanced,
            python_env::delete_venv_command,
            python_env::pip_list_packages,
            python_env::pip_show_package,
            python_env::pip_run_action,
            python_env::pip_freeze_to_file,
            terminal::start_terminal_session,
            terminal::write_terminal_input,
            terminal::stop_terminal_session,
            projects::get_ide_workspace_state,
            projects::record_opened_project,
            projects::remove_recent_project,
            projects::create_pyre_project,
            agent::config::agent_load_config,
            agent::config::agent_save_config,
            agent::config::agent_set_key,
            agent::config::agent_refresh_models,
            agent::session::agent_list_sessions,
            agent::session::agent_delete_session,
            agent::agent_send,
            agent::agent_cancel,
            agent::agent_reset,
            agent::agent_compact,
            agent::agent_load_session,
            agent::agent_rewind,
            agent::agent_respond,
            agent::agent_list_models,
            agent::agent_instruction_files,
            agent::agent_changes,
            agent::agent_revert_file,
            agent::mcp::agent_mcp_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn interactive_python_stdin_and_prompt_flush() {
        let mut child = Command::new("python3")
            .args(["-u", "-c", "name = input('Prompt: '); print('Hello ' + name)"])
            .env("PYTHONUNBUFFERED", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();

        let mut stdin = child.stdin.take().unwrap();
        let mut stdout = child.stdout.take().unwrap();

        let mut buf = [0u8; 256];
        let n = stdout.read(&mut buf).await.unwrap();
        let prompt = String::from_utf8_lossy(&buf[..n]);
        assert!(prompt.contains("Prompt:"));

        stdin.write_all(b"Pyre\n").await.unwrap();
        stdin.flush().await.unwrap();

        let mut rest = String::new();
        stdout.read_to_string(&mut rest).await.unwrap();
        assert!(rest.contains("Hello Pyre"));

        let status = child.wait().await.unwrap();
        assert!(status.success());
    }
}
