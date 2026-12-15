use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

use pyre_python_engine::{
    interpreter::InterpreterScanner,
    venv::{VenvManager, VenvMetadata},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnrichedInterpreter {
    pub executable: String,
    pub path: String,
    pub version: String,
    pub prefix: String,
    pub implementation: String,
    pub platform: String,
    pub environment_type: String,
    pub name: String,
    pub is_project_local: bool,
    pub has_pip: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipPackageInfo {
    pub name: String,
    pub version: String,
    pub latest_version: Option<String>,
    pub latest_filetype: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipShowInfo {
    pub name: String,
    pub version: String,
    pub summary: String,
    pub home_page: String,
    pub author: String,
    pub license: String,
    pub location: String,
    pub requires: String,
    pub required_by: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PipOutputPayload {
    pub stream: String,
    pub line: String,
}

fn is_path_inside(child: &Path, parent: &Path) -> bool {
    let c = std::fs::canonicalize(child).unwrap_or_else(|_| child.to_path_buf());
    let p = std::fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
    c.starts_with(&p)
}

fn classify_environment(prefix: &Path, executable: &Path, project_root: Option<&Path>) -> (String, String, bool) {
    let prefix_str = prefix.to_string_lossy();
    let is_local = project_root
        .map(|root| is_path_inside(prefix, root))
        .unwrap_or(false);

    let has_pyvenv_cfg = prefix.join("pyvenv.cfg").is_file();
    let env_folder_name = prefix
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("python")
        .to_string();

    if is_local {
        return ("Project Venv".to_string(), env_folder_name, true);
    }
    if prefix_str.contains("conda") || prefix_str.contains("miniconda") || prefix_str.contains("anaconda") {
        return ("Conda".to_string(), env_folder_name, false);
    }
    if prefix_str.contains(".pyenv") {
        return ("Pyenv".to_string(), env_folder_name, false);
    }
    if has_pyvenv_cfg || executable.to_string_lossy().contains("venv") {
        return ("Virtualenv".to_string(), env_folder_name, false);
    }
    ("System".to_string(), env_folder_name, false)
}

fn check_pip_binary(prefix: &Path) -> bool {
    #[cfg(windows)]
    let candidates = [
        prefix.join("Scripts").join("pip.exe"),
        prefix.join("Scripts").join("pip3.exe"),
    ];
    #[cfg(not(windows))]
    let candidates = [
        prefix.join("bin").join("pip"),
        prefix.join("bin").join("pip3"),
    ];
    candidates.iter().any(|p| p.is_file())
}

#[tauri::command]
pub async fn discover_python_interpreters(
    project_path: Option<String>,
) -> Result<Vec<EnrichedInterpreter>, String> {
    let root = project_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_default());

    let mut discovered = InterpreterScanner::discover_all(&root).await;

    // Also scan immediate subdirectories in project_root for custom-named venvs (containing pyvenv.cfg)
    if root.is_dir() {
        if let Ok(mut entries) = tokio::fs::read_dir(&root).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                let p = entry.path();
                if p.is_dir() && p.join("pyvenv.cfg").is_file() {
                    let py = VenvManager::get_venv_python_path(&p);
                    if py.is_file()
                        && !discovered
                            .iter()
                            .any(|d| d.executable == py || d.prefix == p)
                    {
                        if let Ok(meta) = InterpreterScanner::validate_interpreter(&py).await {
                            discovered.insert(0, meta);
                        }
                    }
                }
            }
        }
    }

    let proj_ref = project_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(Path::new);

    let mut enriched: Vec<EnrichedInterpreter> = discovered
        .into_iter()
        .map(|meta| {
            let (env_type, name, is_local) =
                classify_environment(&meta.prefix, &meta.executable, proj_ref);
            let has_pip = check_pip_binary(&meta.prefix);
            let exe_str = meta.executable.to_string_lossy().to_string();
            EnrichedInterpreter {
                executable: exe_str.clone(),
                path: exe_str,
                version: meta.version,
                prefix: meta.prefix.to_string_lossy().to_string(),
                implementation: meta.implementation,
                platform: meta.platform,
                environment_type: env_type,
                name,
                is_project_local: is_local,
                has_pip,
            }
        })
        .collect();

    // Sort project-local venvs first
    enriched.sort_by(|a, b| b.is_project_local.cmp(&a.is_project_local));
    Ok(enriched)
}

#[tauri::command]
pub async fn create_venv_advanced(
    project_path: String,
    venv_name: String,
    base_python: Option<String>,
) -> Result<VenvMetadata, String> {
    let root = PathBuf::from(&project_path);
    let clean_name = venv_name.trim();
    if clean_name.is_empty() || clean_name.contains("..") || clean_name.contains('/') {
        return Err("Invalid virtual environment name".to_string());
    }
    let py_ref = base_python
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    VenvManager::create_venv(&root, clean_name, py_ref)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_venv_command(
    project_path: String,
    venv_prefix: String,
) -> Result<(), String> {
    let proj = PathBuf::from(&project_path);
    let target = PathBuf::from(&venv_prefix);
    if !target.is_dir() {
        return Err("Virtual environment folder does not exist".to_string());
    }
    if !target.join("pyvenv.cfg").is_file() {
        return Err("Refusing to delete directory: missing pyvenv.cfg".to_string());
    }
    if !is_path_inside(&target, &proj) {
        return Err("Can only delete virtual environments inside the active project".to_string());
    }
    tokio::fs::remove_dir_all(&target)
        .await
        .map_err(|e| format!("Failed to delete virtual environment: {}", e))
}

#[tauri::command]
pub async fn pip_list_packages(
    python_path: String,
    check_outdated: bool,
) -> Result<Vec<PipPackageInfo>, String> {
    let py = if python_path.trim().is_empty() {
        "python3".to_string()
    } else {
        python_path
    };

    let mut cmd = Command::new(&py);
    cmd.args(["-m", "pip", "list", "--format=json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let out = tokio::time::timeout(Duration::from_secs(12), cmd.output())
        .await
        .map_err(|_| "pip list timed out".to_string())?
        .map_err(|e| format!("Failed to run pip: {}", e))?;

    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "pip list failed (is pip installed in this interpreter?)".to_string()
        } else {
            err
        });
    }

    #[derive(Deserialize)]
    struct RawPkg {
        name: String,
        version: String,
    }

    let installed: Vec<RawPkg> = serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("Failed to parse pip list output: {}", e))?;

    let mut outdated_map = std::collections::HashMap::<String, (String, Option<String>)>::new();
    if check_outdated {
        let mut out_cmd = Command::new(&py);
        out_cmd
            .args(["-m", "pip", "list", "--outdated", "--format=json"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        if let Ok(Ok(res)) = tokio::time::timeout(Duration::from_secs(20), out_cmd.output()).await {
            if res.status.success() {
                #[derive(Deserialize)]
                struct OutdatedPkg {
                    name: String,
                    latest_version: String,
                    latest_filetype: Option<String>,
                }
                if let Ok(list) = serde_json::from_slice::<Vec<OutdatedPkg>>(&res.stdout) {
                    for o in list {
                        outdated_map.insert(o.name.to_lowercase(), (o.latest_version, o.latest_filetype));
                    }
                }
            }
        }
    }

    let packages = installed
        .into_iter()
        .map(|p| {
            let found = outdated_map.get(&p.name.to_lowercase());
            PipPackageInfo {
                name: p.name,
                version: p.version,
                latest_version: found.map(|f| f.0.clone()),
                latest_filetype: found.and_then(|f| f.1.clone()),
            }
        })
        .collect();

    Ok(packages)
}

#[tauri::command]
pub async fn pip_show_package(
    python_path: String,
    package_name: String,
) -> Result<PipShowInfo, String> {
    let py = if python_path.trim().is_empty() {
        "python3".to_string()
    } else {
        python_path
    };

    let out = Command::new(&py)
        .args(["-m", "pip", "show", package_name.trim()])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    let text = String::from_utf8_lossy(&out.stdout);
    let mut info = PipShowInfo {
        name: package_name,
        version: String::new(),
        summary: String::new(),
        home_page: String::new(),
        author: String::new(),
        license: String::new(),
        location: String::new(),
        requires: String::new(),
        required_by: String::new(),
    };

    for line in text.lines() {
        if let Some((k, v)) = line.split_once(':') {
            let val = v.trim().to_string();
            match k.trim() {
                "Name" => info.name = val,
                "Version" => info.version = val,
                "Summary" => info.summary = val,
                "Home-page" => info.home_page = val,
                "Author" => info.author = val,
                "License" => info.license = val,
                "Location" => info.location = val,
                "Requires" => info.requires = val,
                "Required-by" => info.required_by = val,
                _ => {}
            }
        }
    }

    Ok(info)
}

#[tauri::command]
pub async fn pip_run_action(
    app: AppHandle,
    python_path: String,
    action: String,
    packages: Vec<String>,
    requirements_path: Option<String>,
) -> Result<i32, String> {
    let py = if python_path.trim().is_empty() {
        "python3".to_string()
    } else {
        python_path
    };

    let mut args: Vec<String> = vec!["-m".into(), "pip".into()];
    match action.as_str() {
        "install" => {
            if packages.is_empty() {
                return Err("No package specified".to_string());
            }
            args.push("install".into());
            args.extend(packages);
        }
        "upgrade" => {
            if packages.is_empty() {
                return Err("No package specified".to_string());
            }
            args.push("install".into());
            args.push("--upgrade".into());
            args.extend(packages);
        }
        "uninstall" => {
            if packages.is_empty() {
                return Err("No package specified".to_string());
            }
            args.push("uninstall".into());
            args.push("-y".into());
            args.extend(packages);
        }
        "install-requirements" => {
            let req = requirements_path
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "No requirements.txt path specified".to_string())?;
            args.push("install".into());
            args.push("-r".into());
            args.push(req);
        }
        _ => return Err(format!("Unknown pip action: {}", action)),
    }

    let _ = app.emit(
        "pip-output",
        PipOutputPayload {
            stream: "info".to_string(),
            line: format!("$ {} {}", py, args.join(" ")),
        },
    );

    let mut child = Command::new(&py)
        .args(&args)
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Failed to spawn pip: {}", e))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_out = app.clone();
    let t_out = tokio::spawn(async move {
        if let Some(s) = stdout {
            let mut reader = BufReader::new(s).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let _ = app_out.emit(
                    "pip-output",
                    PipOutputPayload {
                        stream: "stdout".to_string(),
                        line,
                    },
                );
            }
        }
    });

    let app_err = app.clone();
    let t_err = tokio::spawn(async move {
        if let Some(s) = stderr {
            let mut reader = BufReader::new(s).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let _ = app_err.emit(
                    "pip-output",
                    PipOutputPayload {
                        stream: "stderr".to_string(),
                        line,
                    },
                );
            }
        }
    });

    let status = tokio::time::timeout(Duration::from_secs(180), child.wait())
        .await
        .map_err(|_| "pip command timed out".to_string())?
        .map_err(|e| e.to_string())?;

    let _ = t_out.await;
    let _ = t_err.await;

    let code = status.code().unwrap_or(-1);
    let _ = app.emit(
        "pip-output",
        PipOutputPayload {
            stream: if code == 0 { "info" } else { "stderr" }.to_string(),
            line: format!("[pip exited with code {}]", code),
        },
    );

    Ok(code)
}

#[tauri::command]
pub async fn pip_freeze_to_file(
    python_path: String,
    target_path: String,
) -> Result<usize, String> {
    let py = if python_path.trim().is_empty() {
        "python3".to_string()
    } else {
        python_path
    };

    let out = Command::new(&py)
        .args(["-m", "pip", "freeze"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let count = text.lines().filter(|l| !l.trim().is_empty()).count();
    tokio::fs::write(&target_path, text.as_bytes())
        .await
        .map_err(|e| format!("Failed to write {}: {}", target_path, e))?;

    Ok(count)
}
