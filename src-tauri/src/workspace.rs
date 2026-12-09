use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tokio::process::Command;

#[derive(Clone, Serialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_hidden: bool,
    pub is_ignored: bool,
    pub size: u64,
    pub extension: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct ProjectFileEntry {
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub extension: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct FileContentResult {
    pub path: String,
    pub content: String,
    pub line_ending: String,
    pub is_binary: bool,
    pub size: u64,
}

#[derive(Clone, Serialize)]
pub struct ProjectSearchMatch {
    pub file_path: String,
    pub relative_path: String,
    pub line_number: usize,
    pub line_text: String,
    pub match_start: usize,
    pub match_end: usize,
}

#[derive(Clone, Serialize)]
pub struct GitRepoInfo {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub statuses: HashMap<String, String>,
    pub changed_count: usize,
}

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    "__pycache__",
    ".venv",
    "venv",
    ".next",
    ".cache",
];

fn is_ignored_name(name: &str) -> bool {
    IGNORED_DIRS.contains(&name)
}

#[tauri::command]
pub fn get_initial_workspace() -> String {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    if cwd.file_name().and_then(|n| n.to_str()) == Some("src-tauri") {
        if let Some(parent) = cwd.parent() {
            return parent.to_string_lossy().to_string();
        }
    }
    cwd.to_string_lossy().to_string()
}

#[tauri::command]
pub async fn list_directory(dir_path: String) -> Result<Vec<FileEntry>, String> {
    tokio::task::spawn_blocking(move || {
        let path = PathBuf::from(&dir_path);
        if !path.exists() {
            return Err(format!("Directory does not exist: {}", dir_path));
        }
        let read_dir = fs::read_dir(&path).map_err(|e| e.to_string())?;
        let mut entries = Vec::new();

        for entry_res in read_dir {
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => continue,
            };
            let file_name = entry.file_name().to_string_lossy().to_string();
            let entry_path = entry.path();
            let metadata = fs::metadata(&entry_path).ok();
            let is_dir = metadata.as_ref().map(|m| m.is_dir()).unwrap_or(false);
            let size = metadata.as_ref().map(|m| m.len()).unwrap_or(0);
            let is_hidden = file_name.starts_with('.');
            let is_ignored = is_ignored_name(&file_name);
            let extension = if is_dir {
                None
            } else {
                entry_path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_lowercase())
            };

            entries.push(FileEntry {
                name: file_name,
                path: entry_path.to_string_lossy().to_string(),
                is_dir,
                is_hidden,
                is_ignored,
                size,
                extension,
            });
        }

        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });

        Ok(entries)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn collect_project_files(
    root: &Path,
    dir: &Path,
    results: &mut Vec<ProjectFileEntry>,
    max_files: usize,
) {
    if results.len() >= max_files {
        return;
    }
    let read_dir = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(_) => return,
    };

    let mut children: Vec<PathBuf> = read_dir
        .filter_map(|e| e.ok().map(|entry| entry.path()))
        .collect();
    children.sort();

    for path in children {
        if results.len() >= max_files {
            break;
        }
        let name = match path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        if path.is_dir() {
            if is_ignored_name(&name) {
                continue;
            }
            collect_project_files(root, &path, results, max_files);
        } else {
            let relative_path = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .to_string();
            let extension = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase());
            results.push(ProjectFileEntry {
                name,
                path: path.to_string_lossy().to_string(),
                relative_path,
                extension,
            });
        }
    }
}

#[tauri::command]
pub async fn list_project_files(
    root_path: String,
    max_files: Option<usize>,
) -> Result<Vec<ProjectFileEntry>, String> {
    tokio::task::spawn_blocking(move || {
        let root = PathBuf::from(&root_path);
        if !root.is_dir() {
            return Err(format!("Not a directory: {}", root_path));
        }
        let mut results = Vec::new();
        collect_project_files(&root, &root, &mut results, max_files.unwrap_or(5000));
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_file_content(file_path: String) -> Result<FileContentResult, String> {
    tokio::task::spawn_blocking(move || {
        let path = PathBuf::from(&file_path);
        let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
        let size = metadata.len();

        if size > 5 * 1024 * 1024 {
            return Ok(FileContentResult {
                path: file_path,
                content: String::new(),
                line_ending: "LF".to_string(),
                is_binary: true,
                size,
            });
        }

        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        let check_len = bytes.len().min(8192);
        if bytes[..check_len].contains(&0) {
            return Ok(FileContentResult {
                path: file_path,
                content: String::new(),
                line_ending: "LF".to_string(),
                is_binary: true,
                size,
            });
        }

        let content = String::from_utf8(bytes).map_err(|_| {
            "File is not valid UTF-8 text and cannot be opened in the editor".to_string()
        })?;
        let line_ending = if content.contains("\r\n") {
            "CRLF".to_string()
        } else {
            "LF".to_string()
        };

        Ok(FileContentResult {
            path: file_path,
            content,
            line_ending,
            is_binary: false,
            size,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn write_file_content(file_path: String, content: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let path = PathBuf::from(&file_path);
        if let Some(parent) = path.parent() {
            if !parent.exists() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
        }
        fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn create_file_or_dir(target_path: String, is_dir: bool) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let path = PathBuf::from(&target_path);
        if path.exists() {
            return Err(format!("Path already exists: {}", target_path));
        }
        if is_dir {
            fs::create_dir_all(&path).map_err(|e| e.to_string())
        } else {
            if let Some(parent) = path.parent() {
                if !parent.exists() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
            }
            fs::write(&path, b"").map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rename_path(old_path: String, new_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let old = PathBuf::from(&old_path);
        let new = PathBuf::from(&new_path);
        if !old.exists() {
            return Err(format!("Source path does not exist: {}", old_path));
        }
        if new.exists() {
            return Err(format!("Destination already exists: {}", new_path));
        }
        fs::rename(&old, &new).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_path(target_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let path = PathBuf::from(&target_path);
        if !path.exists() {
            return Err(format!("Path does not exist: {}", target_path));
        }
        if path.is_dir() {
            fs::remove_dir_all(&path).map_err(|e| e.to_string())
        } else {
            fs::remove_file(&path).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn search_in_project(
    root_path: String,
    query: String,
    case_sensitive: bool,
    max_results: Option<usize>,
) -> Result<Vec<ProjectSearchMatch>, String> {
    tokio::task::spawn_blocking(move || {
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let root = PathBuf::from(&root_path);
        if !root.is_dir() {
            return Err(format!("Not a directory: {}", root_path));
        }
        let mut files = Vec::new();
        collect_project_files(&root, &root, &mut files, 3000);

        let limit = max_results.unwrap_or(250);
        let needle = if case_sensitive {
            query.clone()
        } else {
            query.to_lowercase()
        };
        let mut matches = Vec::new();

        for file in files {
            if matches.len() >= limit {
                break;
            }
            let meta = match fs::metadata(&file.path) {
                Ok(m) => m,
                Err(_) => continue,
            };
            if meta.len() > 1024 * 1024 {
                continue;
            }
            let bytes = match fs::read(&file.path) {
                Ok(b) => b,
                Err(_) => continue,
            };
            let check_len = bytes.len().min(4096);
            if bytes[..check_len].contains(&0) {
                continue;
            }
            let content = match String::from_utf8(bytes) {
                Ok(s) => s,
                Err(_) => continue,
            };

            for (idx, line) in content.lines().enumerate() {
                if matches.len() >= limit {
                    break;
                }
                let haystack = if case_sensitive {
                    line.to_string()
                } else {
                    line.to_lowercase()
                };
                if let Some(pos) = haystack.find(&needle) {
                    let trimmed = if line.len() > 240 {
                        format!("{}...", &line[..240])
                    } else {
                        line.to_string()
                    };
                    matches.push(ProjectSearchMatch {
                        file_path: file.path.clone(),
                        relative_path: file.relative_path.clone(),
                        line_number: idx + 1,
                        line_text: trimmed,
                        match_start: pos,
                        match_end: pos + needle.len(),
                    });
                }
            }
        }

        Ok(matches)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_git_status(root_path: String) -> Result<GitRepoInfo, String> {
    let root = PathBuf::from(&root_path);
    if !root.is_dir() {
        return Ok(GitRepoInfo {
            is_repo: false,
            branch: None,
            ahead: 0,
            behind: 0,
            statuses: HashMap::new(),
            changed_count: 0,
        });
    }

    let branch_out = Command::new("git")
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .current_dir(&root)
        .output()
        .await;

    let branch = match branch_out {
        Ok(out) if out.status.success() => {
            let b = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if b.is_empty() { None } else { Some(b) }
        }
        _ => {
            return Ok(GitRepoInfo {
                is_repo: false,
                branch: None,
                ahead: 0,
                behind: 0,
                statuses: HashMap::new(),
                changed_count: 0,
            });
        }
    };

    let status_out = Command::new("git")
        .args(["status", "--porcelain"])
        .current_dir(&root)
        .output()
        .await;

    let mut statuses = HashMap::new();
    let mut changed_count = 0usize;

    if let Ok(out) = status_out {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                if line.len() < 4 {
                    continue;
                }
                let code = line[..2].trim().to_string();
                let rel_path = line[3..].trim().trim_matches('"').to_string();
                let mapped = if code == "??" || code.contains('A') {
                    "added".to_string()
                } else if code.contains('D') {
                    "removed".to_string()
                } else if code.contains('M') || code.contains('R') {
                    "modified".to_string()
                } else {
                    "modified".to_string()
                };
                let full = root.join(&rel_path).to_string_lossy().to_string();
                statuses.insert(full, mapped);
                changed_count += 1;
            }
        }
    }

    Ok(GitRepoInfo {
        is_repo: true,
        branch,
        ahead: 0,
        behind: 0,
        statuses,
        changed_count,
    })
}

#[tauri::command]
pub async fn pick_folder_dialog() -> Result<Option<String>, String> {
    if let Ok(out) = Command::new("zenity")
        .args(["--file-selection", "--directory", "--title=Open Folder"])
        .output()
        .await
    {
        if out.status.success() {
            let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !path.is_empty() {
                return Ok(Some(path));
            }
        }
        return Ok(None);
    }

    if let Ok(out) = Command::new("kdialog")
        .args(["--getexistingdirectory", "."])
        .output()
        .await
    {
        if out.status.success() {
            let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !path.is_empty() {
                return Ok(Some(path));
            }
        }
        return Ok(None);
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[tokio::test]
    async fn workspace_file_lifecycle_and_search() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_root = std::env::temp_dir().join(format!("pyre_ide_ws_test_{}", nanos));
        fs::create_dir_all(&temp_root).unwrap();

        let root_str = temp_root.to_string_lossy().to_string();
        let file_a = temp_root.join("hello.py").to_string_lossy().to_string();
        let sub_dir = temp_root.join("pkg").to_string_lossy().to_string();
        let file_b = temp_root.join("pkg/mod.rs").to_string_lossy().to_string();

        create_file_or_dir(file_a.clone(), false).await.unwrap();
        create_file_or_dir(sub_dir.clone(), true).await.unwrap();
        write_file_content(file_a.clone(), "print('atom ui')\n".to_string())
            .await
            .unwrap();
        write_file_content(file_b.clone(), "fn atom_theme() {}\n".to_string())
            .await
            .unwrap();

        let entries = list_directory(root_str.clone()).await.unwrap();
        assert_eq!(entries.len(), 2);
        assert!(entries[0].is_dir);
        assert_eq!(entries[0].name, "pkg");
        assert_eq!(entries[1].name, "hello.py");

        let read_res = read_file_content(file_a.clone()).await.unwrap();
        assert!(!read_res.is_binary);
        assert_eq!(read_res.line_ending, "LF");
        assert!(read_res.content.contains("atom ui"));

        let project_files = list_project_files(root_str.clone(), None).await.unwrap();
        assert_eq!(project_files.len(), 2);

        let matches = search_in_project(root_str.clone(), "atom".to_string(), false, None)
            .await
            .unwrap();
        assert_eq!(matches.len(), 2);

        let renamed = temp_root.join("hello_renamed.py").to_string_lossy().to_string();
        rename_path(file_a, renamed.clone()).await.unwrap();
        assert!(Path::new(&renamed).exists());

        delete_path(root_str).await.unwrap();
        assert!(!temp_root.exists());
    }
}
