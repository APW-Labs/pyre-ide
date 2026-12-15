use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

static TERM_COUNTER: AtomicU32 = AtomicU32::new(1);

const PTY_BRIDGE_SCRIPT: &str = r#"
import os, pty, select, subprocess, sys

shell = os.environ.get("SHELL") or "/bin/bash"
if not os.path.exists(shell):
    shell = "/bin/sh"

master, slave = pty.openpty()

args = [shell, "-i"] if "bash" in shell or "zsh" in shell else [shell]
proc = subprocess.Popen(
    args,
    stdin=slave,
    stdout=slave,
    stderr=slave,
    preexec_fn=os.setsid,
    close_fds=True,
)
os.close(slave)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()

try:
    while True:
        r, _, _ = select.select([master, stdin_fd], [], [], 0.1)
        if master in r:
            try:
                data = os.read(master, 4096)
                if not data:
                    break
                os.write(stdout_fd, data)
            except OSError:
                break
        if stdin_fd in r:
            try:
                inp = os.read(stdin_fd, 4096)
                if not inp:
                    break
                os.write(master, inp)
            except OSError:
                break
        if proc.poll() is not None:
            # Drain any trailing output from PTY before exiting
            while True:
                r2, _, _ = select.select([master], [], [], 0.02)
                if master not in r2:
                    break
                try:
                    d = os.read(master, 4096)
                    if not d:
                        break
                    os.write(stdout_fd, d)
                except OSError:
                    break
            break
finally:
    try:
        os.close(master)
    except Exception:
        pass
    try:
        proc.terminate()
    except Exception:
        pass
sys.exit(proc.wait() or 0)
"#;

#[derive(Clone, Serialize)]
pub struct TerminalOutputPayload {
    pub session_id: u32,
    pub data: String,
}

#[derive(Clone, Serialize)]
pub struct TerminalExitPayload {
    pub session_id: u32,
    pub exit_code: Option<i32>,
}

#[derive(Default)]
pub struct TerminalRegistry {
    stdin_senders: Arc<Mutex<HashMap<u32, mpsc::UnboundedSender<String>>>>,
    kill_senders: Arc<Mutex<HashMap<u32, oneshot::Sender<()>>>>,
}

#[tauri::command]
pub async fn start_terminal_session(
    app: AppHandle,
    registry: State<'_, TerminalRegistry>,
    cwd: Option<String>,
    python_path: Option<String>,
) -> Result<u32, String> {
    let session_id = TERM_COUNTER.fetch_add(1, Ordering::Relaxed);

    let work_dir = cwd
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));

    let mut cmd = Command::new("python3");
    cmd.args(["-u", "-c", PTY_BRIDGE_SCRIPT])
        .current_dir(&work_dir)
        .env("TERM", "xterm-256color")
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    // If an active virtualenv python is selected, automatically activate its bin dir in the terminal
    if let Some(py) = python_path.as_deref().filter(|s| !s.trim().is_empty()) {
        let py_path = Path::new(py);
        if let Some(bin_dir) = py_path.parent() {
            if let Some(venv_dir) = bin_dir.parent() {
                if venv_dir.join("pyvenv.cfg").is_file() {
                    let cur_path = std::env::var("PATH").unwrap_or_default();
                    let next_path = format!("{}:{}", bin_dir.display(), cur_path);
                    cmd.env("PATH", next_path);
                    cmd.env("VIRTUAL_ENV", venv_dir);
                }
            }
        }
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start terminal session: {}", e))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to attach terminal stdin".to_string())?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to attach terminal stdout".to_string())?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to attach terminal stderr".to_string())?;

    let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();

    {
        let mut stdins = registry.stdin_senders.lock().unwrap_or_else(|e| e.into_inner());
        stdins.insert(session_id, stdin_tx);
        let mut kills = registry.kill_senders.lock().unwrap_or_else(|e| e.into_inner());
        kills.insert(session_id, kill_tx);
    }

    tokio::spawn(async move {
        while let Some(chunk) = stdin_rx.recv().await {
            if stdin.write_all(chunk.as_bytes()).await.is_err() {
                break;
            }
            if stdin.flush().await.is_err() {
                break;
            }
        }
    });

    let app_out = app.clone();
    let t_out = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        loop {
            match stdout.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let data = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let _ = app_out.emit("terminal-output", TerminalOutputPayload { session_id, data });
                }
            }
        }
    });

    let app_err = app.clone();
    let t_err = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        loop {
            match stderr.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let data = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let _ = app_err.emit("terminal-output", TerminalOutputPayload { session_id, data });
                }
            }
        }
    });

    let stdin_cleanup = registry.stdin_senders.clone();
    let kill_cleanup = registry.kill_senders.clone();

    tokio::spawn(async move {
        let exit_code = tokio::select! {
            _ = &mut kill_rx => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                None
            }
            res = child.wait() => {
                res.ok().and_then(|s| s.code())
            }
        };

        let _ = t_out.await;
        let _ = t_err.await;

        {
            let mut stdins = stdin_cleanup.lock().unwrap_or_else(|e| e.into_inner());
            stdins.remove(&session_id);
            let mut kills = kill_cleanup.lock().unwrap_or_else(|e| e.into_inner());
            kills.remove(&session_id);
        }

        let _ = app.emit("terminal-exit", TerminalExitPayload { session_id, exit_code });
    });

    Ok(session_id)
}

#[tauri::command]
pub async fn write_terminal_input(
    registry: State<'_, TerminalRegistry>,
    session_id: u32,
    input: String,
) -> Result<(), String> {
    let sender = {
        let map = registry.stdin_senders.lock().unwrap_or_else(|e| e.into_inner());
        map.get(&session_id).cloned()
    };

    if let Some(tx) = sender {
        tx.send(input)
            .map_err(|_| "Terminal session is closed".to_string())
    } else {
        Err(format!("No active terminal session {}", session_id))
    }
}

#[tauri::command]
pub async fn stop_terminal_session(
    registry: State<'_, TerminalRegistry>,
    session_id: u32,
) -> Result<(), String> {
    let kill_tx = {
        let mut kills = registry.kill_senders.lock().unwrap_or_else(|e| e.into_inner());
        kills.remove(&session_id)
    };
    {
        let mut stdins = registry.stdin_senders.lock().unwrap_or_else(|e| e.into_inner());
        stdins.remove(&session_id);
    }

    if let Some(tx) = kill_tx {
        let _ = tx.send(());
    }
    Ok(())
}
