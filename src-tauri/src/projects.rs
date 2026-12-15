use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use pyre_python_engine::venv::VenvManager;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentProjectEntry {
    pub name: String,
    pub path: String,
    pub last_opened: u64,
    pub python_path: Option<String>,
    pub has_venv: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct IdeWorkspaceState {
    pub projects_root: String,
    pub last_project: Option<String>,
    pub recent_projects: Vec<RecentProjectEntry>,
}

pub(crate) fn home_directory() -> PathBuf {
    if let Some(h) = std::env::var_os("HOME") {
        return PathBuf::from(h);
    }
    if let Some(h) = std::env::var_os("USERPROFILE") {
        return PathBuf::from(h);
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn default_projects_root() -> PathBuf {
    home_directory().join("PyreProjects")
}

fn state_file_path() -> PathBuf {
    home_directory().join(".pyre-ide").join("workspace_state.json")
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn has_project_venv(dir: &Path) -> bool {
    [".venv", "venv", "env"]
        .iter()
        .any(|name| dir.join(name).join("pyvenv.cfg").is_file())
}

fn read_state_sync() -> IdeWorkspaceState {
    let projects_root = default_projects_root();
    let path = state_file_path();
    let mut state: IdeWorkspaceState = if path.is_file() {
        fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        IdeWorkspaceState::default()
    };

    if state.projects_root.trim().is_empty() {
        state.projects_root = projects_root.to_string_lossy().to_string();
    }

    // Filter out deleted directories and refresh venv flags
    state.recent_projects.retain(|entry| Path::new(&entry.path).is_dir());
    for entry in &mut state.recent_projects {
        entry.has_venv = has_project_venv(Path::new(&entry.path));
    }

    if let Some(ref lp) = state.last_project {
        if !Path::new(lp).is_dir() {
            state.last_project = None;
        }
    }

    state
}

fn write_state_sync(state: &IdeWorkspaceState) -> Result<(), String> {
    let path = state_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_ide_workspace_state() -> Result<IdeWorkspaceState, String> {
    tokio::task::spawn_blocking(|| {
        let root = default_projects_root();
        let _ = fs::create_dir_all(&root);
        let mut state = read_state_sync();

        // Also include any project folders found inside ~/PyreProjects that aren't in recents yet
        if let Ok(entries) = fs::read_dir(&state.projects_root) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_string();
                if name.starts_with('.') {
                    continue;
                }
                let p_str = p.to_string_lossy().to_string();
                if !state.recent_projects.iter().any(|r| r.path == p_str) {
                    state.recent_projects.push(RecentProjectEntry {
                        name,
                        path: p_str,
                        last_opened: 0,
                        python_path: None,
                        has_venv: has_project_venv(&p),
                    });
                }
            }
        }

        state
            .recent_projects
            .sort_by(|a, b| b.last_opened.cmp(&a.last_opened));
        Ok(state)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn record_opened_project(
    project_path: String,
    python_path: Option<String>,
) -> Result<IdeWorkspaceState, String> {
    tokio::task::spawn_blocking(move || {
        let p = PathBuf::from(&project_path);
        if !p.is_dir() {
            return Err(format!("Project folder does not exist: {}", project_path));
        }

        let mut state = read_state_sync();
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&project_path)
            .to_string();

        state.last_project = Some(project_path.clone());
        state.recent_projects.retain(|r| r.path != project_path);
        state.recent_projects.insert(
            0,
            RecentProjectEntry {
                name,
                path: project_path,
                last_opened: now_unix_secs(),
                python_path,
                has_venv: has_project_venv(&p),
            },
        );
        state.recent_projects.truncate(20);
        write_state_sync(&state)?;
        Ok(state)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn remove_recent_project(project_path: String) -> Result<IdeWorkspaceState, String> {
    tokio::task::spawn_blocking(move || {
        let mut state = read_state_sync();
        state.recent_projects.retain(|r| r.path != project_path);
        if state.last_project.as_deref() == Some(project_path.as_str()) {
            state.last_project = state.recent_projects.first().map(|r| r.path.clone());
        }
        write_state_sync(&state)?;
        Ok(state)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn create_pyre_project(
    name: String,
    location: Option<String>,
    template: String,
    create_venv: bool,
    base_python: Option<String>,
) -> Result<RecentProjectEntry, String> {
    let clean_name = name.trim().to_string();
    if clean_name.is_empty() || clean_name.contains("..") || clean_name.contains('/') {
        return Err("Invalid project name".to_string());
    }

    let parent_dir = location
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(default_projects_root);

    let project_dir = parent_dir.join(&clean_name);
    let dir_clone = project_dir.clone();
    let name_clone = clean_name.clone();

    tokio::task::spawn_blocking(move || {
        if dir_clone.exists() {
            return Err(format!("Project folder already exists: {}", dir_clone.display()));
        }
        fs::create_dir_all(&dir_clone).map_err(|e| e.to_string())?;

        let gitignore = ".venv/\n__pycache__/\n*.pyc\n.pytest_cache/\ndist/\nbuild/\n";
        fs::write(dir_clone.join(".gitignore"), gitignore).map_err(|e| e.to_string())?;

        match template.as_str() {
            "package" => {
                let pkg_name = name_clone.to_lowercase().replace('-', "_");
                let pkg_dir = dir_clone.join(&pkg_name);
                fs::create_dir_all(&pkg_dir).map_err(|e| e.to_string())?;
                fs::write(
                    pkg_dir.join("__init__.py"),
                    format!("\"\"\"{name_clone} package.\"\"\"\n\n__version__ = \"0.1.0\"\n"),
                )
                .map_err(|e| e.to_string())?;
                fs::write(
                    pkg_dir.join("core.py"),
                    "def greet(name: str) -> str:\n    \"\"\"Return a friendly greeting.\"\"\"\n    return f\"Hello, {name}!\"\n",
                )
                .map_err(|e| e.to_string())?;
                fs::write(
                    dir_clone.join("pyproject.toml"),
                    format!(
                        "[project]\nname = \"{name_clone}\"\nversion = \"0.1.0\"\ndependencies = []\n"
                    ),
                )
                .map_err(|e| e.to_string())?;
                fs::write(
                    dir_clone.join("main.py"),
                    format!("from {pkg_name}.core import greet\n\nif __name__ == \"__main__\":\n    print(greet(\"Pyre IDE\"))\n"),
                )
                .map_err(|e| e.to_string())?;
            }
            "empty" => {
                fs::write(
                    dir_clone.join("README.md"),
                    format!("# {name_clone}\n\nCreated with Pyre IDE.\n"),
                )
                .map_err(|e| e.to_string())?;
            }
            _ => {
                // Default "script" project
                fs::write(
                    dir_clone.join("main.py"),
                    format!(
                        "\"\"\"{name_clone} — starter Python application.\"\"\"\n\n\ndef main() -> None:\n    name = input(\"Enter your name: \") or \"Developer\"\n    print(f\"Welcome to {name_clone}, {{name}}!\")\n\n\nif __name__ == \"__main__\":\n    main()\n"
                    ),
                )
                .map_err(|e| e.to_string())?;
                fs::write(dir_clone.join("requirements.txt"), "").map_err(|e| e.to_string())?;
            }
        }

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;

    let mut created_python: Option<String> = None;

    if create_venv {
        let py_ref = base_python
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let meta = VenvManager::create_venv(&project_dir, ".venv", py_ref)
            .await
            .map_err(|e| e.to_string())?;
        created_python = Some(meta.python_executable.to_string_lossy().to_string());
    }

    let proj_str = project_dir.to_string_lossy().to_string();
    let state = record_opened_project(proj_str.clone(), created_python.clone()).await?;
    Ok(state
        .recent_projects
        .into_iter()
        .find(|r| r.path == proj_str)
        .unwrap_or(RecentProjectEntry {
            name: clean_name,
            path: proj_str,
            last_opened: now_unix_secs(),
            python_path: created_python,
            has_venv: create_venv,
        }))
}
