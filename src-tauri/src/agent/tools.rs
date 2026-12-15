use serde_json::{json, Value};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use super::config::{PermissionMode, Permissions};
use super::provider::{ToolCall, ToolSpec};

const MAX_OUTPUT: usize = 30_000;
const DEFAULT_READ_LINES: usize = 2000;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Category {
    Read,
    Edit,
    Terminal,
}

pub fn category(name: &str) -> Category {
    match name {
        "edit_file" | "write_file" => Category::Edit,
        "run_command" => Category::Terminal,
        _ => Category::Read,
    }
}

pub fn mode_for(permissions: &Permissions, category: Category) -> PermissionMode {
    match category {
        Category::Read => PermissionMode::Auto,
        Category::Edit => permissions.edit,
        Category::Terminal => permissions.terminal,
    }
}

pub fn shell_name() -> &'static str {
    if cfg!(windows) { "PowerShell" } else { "sh" }
}

pub fn specs(permissions: &Permissions, plan_mode: bool) -> Vec<ToolSpec> {
    let all = vec![
        ToolSpec {
            name: "update_plan",
            description: "Create or update the task checklist shown to the user. Send the full list every time. Use it for any task with 3+ steps; keep exactly one item in_progress while working and mark items completed as soon as they are done.",
            schema: json!({
                "type": "object",
                "properties": {
                    "todos": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "content": { "type": "string" },
                                "status": { "type": "string", "enum": ["pending", "in_progress", "completed"] }
                            },
                            "required": ["content", "status"]
                        }
                    }
                },
                "required": ["todos"]
            }),
        },
        ToolSpec {
            name: "read_file",
            description: "Read a text file from the project. Returns numbered lines. Use offset/limit for large files.",
            schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Path relative to the project root" },
                    "offset": { "type": "integer", "description": "1-based line to start from" },
                    "limit": { "type": "integer", "description": "Maximum number of lines to return" }
                },
                "required": ["path"]
            }),
        },
        ToolSpec {
            name: "list_dir",
            description: "List the entries of a directory in the project. Directories end with '/'.",
            schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Directory relative to the project root; empty for the root" }
                }
            }),
        },
        ToolSpec {
            name: "find_files",
            description: "Find files by path. Supports * and ? wildcards (e.g. 'src/**.py', '*test*'); without wildcards matches any path containing the text.",
            schema: json!({
                "type": "object",
                "properties": { "pattern": { "type": "string" } },
                "required": ["pattern"]
            }),
        },
        ToolSpec {
            name: "search",
            description: "Search file contents across the project for a literal string. Returns path:line: text.",
            schema: json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "case_sensitive": { "type": "boolean" }
                },
                "required": ["query"]
            }),
        },
        ToolSpec {
            name: "edit_file",
            description: "Replace an exact string in a file. old_string must match the file exactly (including indentation) and be unique unless replace_all is true. Read the file first.",
            schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "old_string": { "type": "string" },
                    "new_string": { "type": "string" },
                    "replace_all": { "type": "boolean" }
                },
                "required": ["path", "old_string", "new_string"]
            }),
        },
        ToolSpec {
            name: "write_file",
            description: "Create a file or overwrite it entirely. Parent directories are created. Prefer edit_file for changes to existing files.",
            schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["path", "content"]
            }),
        },
        ToolSpec {
            name: "run_command",
            description: if cfg!(windows) {
                "Run a PowerShell command in the project root and return its exit code and output. Non-interactive; use for builds, tests, git, package managers."
            } else {
                "Run a shell command (sh) in the project root and return its exit code and output. Non-interactive; use for builds, tests, git, package managers."
            },
            schema: json!({
                "type": "object",
                "properties": {
                    "command": { "type": "string" },
                    "timeout_secs": { "type": "integer", "description": "Default 120, max 600" }
                },
                "required": ["command"]
            }),
        },
    ];
    all.into_iter()
        .filter(|t| {
            let category = category(t.name);
            !(plan_mode && category != Category::Read) && mode_for(permissions, category) != PermissionMode::Off
        })
        .collect()
}

fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

pub fn resolve(root: &Path, raw: &str) -> Result<PathBuf, String> {
    let raw = raw.trim();
    let candidate = if Path::new(raw).is_absolute() { PathBuf::from(raw) } else { root.join(raw) };
    let resolved = normalize(&candidate);
    if resolved.starts_with(normalize(root)) {
        Ok(resolved)
    } else {
        Err(format!("'{raw}' is outside the project folder"))
    }
}

fn str_arg<'a>(input: &'a Value, key: &str) -> Result<&'a str, String> {
    input[key].as_str().ok_or_else(|| format!("Missing string argument '{key}'"))
}

fn tail(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let mut start = text.len() - max;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    format!("[output truncated]\n{}", &text[start..])
}

fn wildcard(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti, mut star, mut mark) = (0, 0, None, 0);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            pi += 1;
            mark = ti;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}

pub fn touched_path(root: &Path, call: &ToolCall) -> Option<String> {
    if category(&call.name) != Category::Edit {
        return None;
    }
    let raw = call.input["path"].as_str()?;
    resolve(root, raw).ok().map(|p| p.to_string_lossy().to_string())
}

pub async fn execute(root: &Path, call: &ToolCall) -> Result<String, String> {
    let input = &call.input;
    match call.name.as_str() {
        "read_file" => read_file(root, input).await,
        "list_dir" => list_dir(root, input).await,
        "find_files" => find_files(root, input).await,
        "search" => search(root, input).await,
        "edit_file" => edit_file(root, input).await,
        "write_file" => write_file(root, input).await,
        "run_command" => run_command(root, input).await,
        other => Err(format!("Unknown tool '{other}'")),
    }
}

async fn read_file(root: &Path, input: &Value) -> Result<String, String> {
    let path = resolve(root, str_arg(input, "path")?)?;
    let bytes = tokio::fs::read(&path).await.map_err(|e| format!("{}: {e}", path.display()))?;
    if bytes[..bytes.len().min(8192)].contains(&0) {
        return Err("File looks binary".into());
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let offset = input["offset"].as_u64().unwrap_or(1).max(1) as usize;
    let limit = input["limit"].as_u64().map(|l| l as usize).unwrap_or(DEFAULT_READ_LINES);
    let start = (offset - 1).min(lines.len());
    let end = start.saturating_add(limit).min(lines.len());
    let mut out = String::new();
    for (i, line) in lines[start..end].iter().enumerate() {
        let line: String = line.chars().take(2000).collect();
        out.push_str(&format!("{:>6}\t{}\n", start + i + 1, line));
    }
    if lines.is_empty() {
        out.push_str("(empty file)\n");
    } else if end < lines.len() || start > 0 {
        out.push_str(&format!("(lines {}-{} of {})\n", start + 1, end, lines.len()));
    }
    Ok(out)
}

async fn list_dir(root: &Path, input: &Value) -> Result<String, String> {
    let dir = resolve(root, input["path"].as_str().unwrap_or(""))?;
    let mut reader = tokio::fs::read_dir(&dir).await.map_err(|e| format!("{}: {e}", dir.display()))?;
    let mut entries = Vec::new();
    while let Ok(Some(entry)) = reader.next_entry().await {
        let name = entry.file_name().to_string_lossy().to_string();
        let is_dir = entry.file_type().await.map(|t| t.is_dir()).unwrap_or(false);
        entries.push(if is_dir { format!("{name}/") } else { name });
    }
    entries.sort();
    let total = entries.len();
    entries.truncate(500);
    let mut out = entries.join("\n");
    if total > 500 {
        out.push_str(&format!("\n({} more entries)", total - 500));
    }
    Ok(if out.is_empty() { "(empty directory)".into() } else { out })
}

async fn find_files(root: &Path, input: &Value) -> Result<String, String> {
    let pattern = str_arg(input, "pattern")?.replace('\\', "/").to_lowercase();
    let files =
        crate::workspace::list_project_files(root.to_string_lossy().to_string(), Some(20_000)).await?;
    let has_wildcard = pattern.contains(['*', '?']);
    let hits: Vec<String> = files
        .into_iter()
        .map(|f| f.relative_path.replace('\\', "/"))
        .filter(|rel| {
            let lower = rel.to_lowercase();
            if has_wildcard { wildcard(&pattern, &lower) } else { lower.contains(&pattern) }
        })
        .take(200)
        .collect();
    Ok(if hits.is_empty() { "No files found".into() } else { hits.join("\n") })
}

async fn search(root: &Path, input: &Value) -> Result<String, String> {
    let query = str_arg(input, "query")?.to_string();
    let case_sensitive = input["case_sensitive"].as_bool().unwrap_or(false);
    let matches = crate::workspace::search_in_project(
        root.to_string_lossy().to_string(),
        query,
        case_sensitive,
        Some(100),
    )
    .await?;
    if matches.is_empty() {
        return Ok("No matches".into());
    }
    Ok(matches
        .iter()
        .map(|m| format!("{}:{}: {}", m.relative_path.replace('\\', "/"), m.line_number, m.line_text.trim()))
        .collect::<Vec<_>>()
        .join("\n"))
}

async fn edit_file(root: &Path, input: &Value) -> Result<String, String> {
    let path = resolve(root, str_arg(input, "path")?)?;
    let old = str_arg(input, "old_string")?;
    let new = str_arg(input, "new_string")?;
    let replace_all = input["replace_all"].as_bool().unwrap_or(false);
    if old.is_empty() {
        return Err("old_string is empty; use write_file to create files".into());
    }
    let content = tokio::fs::read_to_string(&path).await.map_err(|e| format!("{}: {e}", path.display()))?;

    let (old, new) = if !content.contains(old) && content.contains("\r\n") {
        (old.replace("\r\n", "\n").replace('\n', "\r\n"), new.replace("\r\n", "\n").replace('\n', "\r\n"))
    } else {
        (old.to_string(), new.to_string())
    };
    let count = content.matches(old.as_str()).count();
    if count == 0 {
        return Err("old_string was not found in the file. Read the file and copy the text exactly.".into());
    }
    if count > 1 && !replace_all {
        return Err(format!(
            "old_string matches {count} places. Include more surrounding lines or set replace_all."
        ));
    }
    let updated = if replace_all { content.replace(&old, &new) } else { content.replacen(&old, &new, 1) };
    tokio::fs::write(&path, updated).await.map_err(|e| e.to_string())?;
    Ok(format!("Edited {} ({count} replacement{})", path.display(), if count == 1 { "" } else { "s" }))
}

async fn write_file(root: &Path, input: &Value) -> Result<String, String> {
    let path = resolve(root, str_arg(input, "path")?)?;
    let content = str_arg(input, "content")?;
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
    }
    let existed = path.exists();
    tokio::fs::write(&path, content).await.map_err(|e| e.to_string())?;
    Ok(format!(
        "{} {} ({} lines)",
        if existed { "Overwrote" } else { "Created" },
        path.display(),
        content.lines().count()
    ))
}

async fn run_command(root: &Path, input: &Value) -> Result<String, String> {
    let script = str_arg(input, "command")?;
    let timeout = input["timeout_secs"].as_u64().unwrap_or(120).clamp(1, 600);

    let mut cmd = if cfg!(windows) {
        let mut c = crate::command("powershell");
        c.args(["-NoProfile", "-NonInteractive", "-Command"])
            .arg(format!("[Console]::OutputEncoding=[Text.Encoding]::UTF8; {script}"));
        c
    } else {
        let mut c = crate::command("sh");
        c.arg("-c").arg(script);
        c
    };
    cmd.current_dir(root)
        .env("GIT_PAGER", "cat")
        .env("PAGER", "cat")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let child = cmd.spawn().map_err(|e| format!("Failed to start {}: {e}", shell_name()))?;
    let output = tokio::time::timeout(Duration::from_secs(timeout), child.wait_with_output())
        .await
        .map_err(|_| format!("Command timed out after {timeout}s and was killed"))?
        .map_err(|e| e.to_string())?;

    let mut text = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stderr.trim().is_empty() {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&stderr);
    }
    let code = output.status.code().map(|c| c.to_string()).unwrap_or_else(|| "killed".into());
    Ok(format!("exit code: {code}\n{}", tail(text.trim_end(), MAX_OUTPUT)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_blocks_escape() {
        let root = std::env::temp_dir().join("pyre_agent_root");
        assert!(resolve(&root, "src/main.py").is_ok());
        assert!(resolve(&root, "./a/../b.txt").is_ok());
        assert!(resolve(&root, "../outside.txt").is_err());
        assert!(resolve(&root, "a/../../outside.txt").is_err());
    }

    #[test]
    fn wildcard_matches() {
        assert!(wildcard("*.py", "src/main.py"));
        assert!(wildcard("src/*test?.rs", "src/a/mytest1.rs"));
        assert!(!wildcard("*.rs", "main.py"));
    }

    #[test]
    fn tail_respects_char_boundaries() {
        let s = "é".repeat(10);
        assert!(tail(&s, 5).ends_with('é'));
    }
}
