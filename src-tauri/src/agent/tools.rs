use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Child;
use tokio::sync::oneshot;

use super::config::{PermissionMode, Permissions};
use super::provider::{ToolCall, ToolSpec};

const MAX_OUTPUT: usize = 30_000;
const MAX_FETCH: usize = 60_000;
const DEFAULT_READ_LINES: usize = 2000;
const BACKGROUND_BUFFER: usize = 400_000;

pub type OutputSink<'a> = &'a (dyn Fn(&str) + Send + Sync);

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Category {
    Read,
    Edit,
    Terminal,
    Web,
    Mcp,
}

pub fn category(name: &str) -> Category {
    match name {
        "edit_file" | "write_file" | "delete_path" | "move_path" => Category::Edit,
        "run_command" => Category::Terminal,
        "web_fetch" => Category::Web,
        n if n.starts_with("mcp__") => Category::Mcp,
        _ => Category::Read,
    }
}

pub fn mode_for(permissions: &Permissions, category: Category) -> PermissionMode {
    match category {
        Category::Read => PermissionMode::Auto,
        Category::Edit => permissions.edit,
        Category::Terminal => permissions.terminal,
        Category::Web => permissions.web,
        Category::Mcp => permissions.mcp,
    }
}

pub fn shell_name() -> &'static str {
    if cfg!(windows) { "PowerShell" } else { "sh" }
}

fn spec(name: &str, description: &str, schema: Value) -> ToolSpec {
    ToolSpec { name: name.into(), description: description.into(), schema }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Main,
    Plan,
    SubAgent,
}

pub fn specs(permissions: &Permissions, scope: Scope, extra: &[ToolSpec]) -> Vec<ToolSpec> {
    let shell = shell_name();
    let all = vec![
        spec(
            "update_plan",
            "Create or update the task checklist shown to the user. Send the full list every time. Use it for any task with 3+ steps; keep exactly one item in_progress while working and mark items completed as soon as they are done.",
            json!({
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
        ),
        spec(
            "task",
            "Delegate a self-contained research task to a read-only sub-agent with its own context (searching, reading many files, answering a question about the codebase). Returns its final report. Use it to keep your own context small; give it a complete, specific prompt.",
            json!({
                "type": "object",
                "properties": {
                    "description": { "type": "string", "description": "3-6 word label shown to the user" },
                    "prompt": { "type": "string", "description": "Full instructions and what to report back" }
                },
                "required": ["description", "prompt"]
            }),
        ),
        spec(
            "read_file",
            "Read a text file from the project. Returns numbered lines. Use offset/limit for large files.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Path relative to the project root" },
                    "offset": { "type": "integer", "description": "1-based line to start from" },
                    "limit": { "type": "integer", "description": "Maximum number of lines to return" }
                },
                "required": ["path"]
            }),
        ),
        spec(
            "list_dir",
            "List the entries of a directory in the project. Directories end with '/'.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Directory relative to the project root; empty for the root" }
                }
            }),
        ),
        spec(
            "find_files",
            "Find files by path. Supports * and ? wildcards (e.g. 'src/*.py', '*test*'); without wildcards matches any path containing the text.",
            json!({
                "type": "object",
                "properties": { "pattern": { "type": "string" } },
                "required": ["pattern"]
            }),
        ),
        spec(
            "search",
            "Search file contents across the project for a literal string. Returns path:line: text.",
            json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "case_sensitive": { "type": "boolean" }
                },
                "required": ["query"]
            }),
        ),
        spec(
            "edit_file",
            "Replace an exact string in a file. old_string must match the file exactly (including indentation) and be unique unless replace_all is true. Read the file first.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "old_string": { "type": "string" },
                    "new_string": { "type": "string" },
                    "replace_all": { "type": "boolean" }
                },
                "required": ["path", "old_string", "new_string"]
            }),
        ),
        spec(
            "write_file",
            "Create a file or overwrite it entirely. Parent directories are created. Prefer edit_file for changes to existing files.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["path", "content"]
            }),
        ),
        spec(
            "delete_path",
            "Delete a file or an empty directory in the project.",
            json!({
                "type": "object",
                "properties": { "path": { "type": "string" } },
                "required": ["path"]
            }),
        ),
        spec(
            "move_path",
            "Move or rename a file or directory inside the project. The destination must not exist.",
            json!({
                "type": "object",
                "properties": {
                    "from": { "type": "string" },
                    "to": { "type": "string" }
                },
                "required": ["from", "to"]
            }),
        ),
        spec(
            "run_command",
            &format!(
                "Run a {shell} command in the project root and return its exit code and output. Non-interactive. \
                 Set background=true for servers, watchers or anything long-running; then use command_output and stop_command."
            ),
            json!({
                "type": "object",
                "properties": {
                    "command": { "type": "string" },
                    "timeout_secs": { "type": "integer", "description": "Default 120, max 600 (foreground only)" },
                    "background": { "type": "boolean" }
                },
                "required": ["command"]
            }),
        ),
        spec(
            "command_output",
            "Read new output from a background command started with run_command(background=true), and whether it is still running.",
            json!({
                "type": "object",
                "properties": {
                    "id": { "type": "integer" },
                    "wait_secs": { "type": "integer", "description": "Wait up to this many seconds (max 30) for the process to exit first" }
                },
                "required": ["id"]
            }),
        ),
        spec(
            "stop_command",
            "Stop a background command started with run_command(background=true).",
            json!({
                "type": "object",
                "properties": { "id": { "type": "integer" } },
                "required": ["id"]
            }),
        ),
        spec(
            "web_fetch",
            "Fetch a web page or text resource over HTTP(S) and return it as plain text. Use it for documentation, changelogs and error messages.",
            json!({
                "type": "object",
                "properties": { "url": { "type": "string" } },
                "required": ["url"]
            }),
        ),
    ];

    all.into_iter()
        .chain(extra.iter().cloned())
        .filter(|t| {
            let category = category(&t.name);
            let allowed_in_scope = match scope {
                Scope::Main => true,
                Scope::Plan => matches!(category, Category::Read | Category::Web),
                Scope::SubAgent => {
                    matches!(category, Category::Read | Category::Web)
                        && !matches!(t.name.as_str(), "update_plan" | "task" | "command_output" | "stop_command")
                }
            };
            allowed_in_scope && mode_for(permissions, category) != PermissionMode::Off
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

pub fn edit_targets(root: &Path, call: &ToolCall) -> Vec<PathBuf> {
    if category(&call.name) != Category::Edit {
        return Vec::new();
    }
    let keys: &[&str] = if call.name == "move_path" { &["from", "to"] } else { &["path"] };
    keys.iter()
        .filter_map(|k| call.input[*k].as_str())
        .filter_map(|raw| resolve(root, raw).ok())
        .collect()
}

pub async fn execute(root: &Path, call: &ToolCall, on_output: OutputSink<'_>) -> Result<String, String> {
    let input = &call.input;
    match call.name.as_str() {
        "read_file" => read_file(root, input).await,
        "list_dir" => list_dir(root, input).await,
        "find_files" => find_files(root, input).await,
        "search" => search(root, input).await,
        "edit_file" => edit_file(root, input).await,
        "write_file" => write_file(root, input).await,
        "delete_path" => delete_path(root, input).await,
        "move_path" => move_path(root, input).await,
        "run_command" if input["background"].as_bool().unwrap_or(false) => run_background(root, input).await,
        "run_command" => run_command(root, input, on_output).await,
        "command_output" => command_output(input).await,
        "stop_command" => stop_command(input),
        "web_fetch" => web_fetch(input).await,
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

async fn delete_path(root: &Path, input: &Value) -> Result<String, String> {
    let path = resolve(root, str_arg(input, "path")?)?;
    if path == resolve(root, "")? {
        return Err("Refusing to delete the project root".into());
    }
    let meta = tokio::fs::metadata(&path).await.map_err(|e| format!("{}: {e}", path.display()))?;
    if meta.is_dir() {
        tokio::fs::remove_dir(&path)
            .await
            .map_err(|e| format!("{}: {e} (only empty directories can be deleted)", path.display()))?;
    } else {
        tokio::fs::remove_file(&path).await.map_err(|e| e.to_string())?;
    }
    Ok(format!("Deleted {}", path.display()))
}

async fn move_path(root: &Path, input: &Value) -> Result<String, String> {
    let from = resolve(root, str_arg(input, "from")?)?;
    let to = resolve(root, str_arg(input, "to")?)?;
    if !from.exists() {
        return Err(format!("{} does not exist", from.display()));
    }
    if to.exists() {
        return Err(format!("{} already exists", to.display()));
    }
    if let Some(parent) = to.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
    }
    tokio::fs::rename(&from, &to).await.map_err(|e| e.to_string())?;
    Ok(format!("Moved {} to {}", from.display(), to.display()))
}

fn shell_command(root: &Path, script: &str) -> tokio::process::Command {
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
    cmd
}

async fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        if let Some(pid) = child.id() {
            let _ = crate::command("taskkill")
                .args(["/T", "/F", "/PID", &pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await;
        }
    }
    let _ = child.kill().await;
}

async fn read_some<R: AsyncRead + Unpin>(reader: &mut Option<R>, buf: &mut [u8]) -> Option<usize> {
    match reader {
        Some(r) => match r.read(buf).await {
            Ok(0) | Err(_) => None,
            Ok(n) => Some(n),
        },
        None => std::future::pending().await,
    }
}

async fn drive(
    child: &mut Child,
    emit: &mut (dyn FnMut(&str) + Send),
    stop: impl Future<Output = String>,
) -> Result<Option<i32>, String> {
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    let mut out_buf = [0u8; 4096];
    let mut err_buf = [0u8; 4096];
    tokio::pin!(stop);
    while stdout.is_some() || stderr.is_some() {
        tokio::select! {
            n = read_some(&mut stdout, &mut out_buf) => match n {
                Some(n) => emit(&String::from_utf8_lossy(&out_buf[..n])),
                None => stdout = None,
            },
            n = read_some(&mut stderr, &mut err_buf) => match n {
                Some(n) => emit(&String::from_utf8_lossy(&err_buf[..n])),
                None => stderr = None,
            },
            reason = &mut stop => {
                kill_tree(child).await;
                return Err(reason);
            }
        }
    }
    tokio::select! {
        status = child.wait() => Ok(status.ok().and_then(|s| s.code())),
        reason = &mut stop => {
            kill_tree(child).await;
            Err(reason)
        }
    }
}

async fn run_command(root: &Path, input: &Value, on_output: OutputSink<'_>) -> Result<String, String> {
    let script = str_arg(input, "command")?;
    let timeout = input["timeout_secs"].as_u64().unwrap_or(120).clamp(1, 600);
    let mut child = shell_command(root, script)
        .spawn()
        .map_err(|e| format!("Failed to start {}: {e}", shell_name()))?;

    let mut output = String::new();
    let mut emit = |chunk: &str| {
        output.push_str(chunk);
        on_output(chunk);
    };
    let stop = async move {
        tokio::time::sleep(Duration::from_secs(timeout)).await;
        format!("Command timed out after {timeout}s and was killed. Use background=true for long-running processes.")
    };
    let result = drive(&mut child, &mut emit, stop).await;
    let output = tail(output.trim_end(), MAX_OUTPUT);
    match result {
        Ok(code) => Ok(format!(
            "exit code: {}\n{output}",
            code.map(|c| c.to_string()).unwrap_or_else(|| "killed".into())
        )),
        Err(reason) => Err(format!("{reason}\n{output}")),
    }
}

struct Background {
    command: String,
    unread: Arc<Mutex<String>>,
    exit: Arc<Mutex<Option<String>>>,
    kill: Option<oneshot::Sender<()>>,
}

static BACKGROUND: LazyLock<Mutex<HashMap<u32, Background>>> = LazyLock::new(Default::default);
static NEXT_BACKGROUND: AtomicU32 = AtomicU32::new(1);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

async fn run_background(root: &Path, input: &Value) -> Result<String, String> {
    let script = str_arg(input, "command")?.to_string();
    let mut child = shell_command(root, &script)
        .spawn()
        .map_err(|e| format!("Failed to start {}: {e}", shell_name()))?;
    let id = NEXT_BACKGROUND.fetch_add(1, Ordering::Relaxed);
    let unread = Arc::new(Mutex::new(String::new()));
    let exit = Arc::new(Mutex::new(None));
    let (kill_tx, kill_rx) = oneshot::channel::<()>();

    let (task_unread, task_exit) = (unread.clone(), exit.clone());
    tokio::spawn(async move {
        let mut emit = |chunk: &str| {
            let mut buf = lock(&task_unread);
            buf.push_str(chunk);
            if buf.len() > BACKGROUND_BUFFER {
                let mut cut = buf.len() - BACKGROUND_BUFFER / 2;
                while !buf.is_char_boundary(cut) {
                    cut += 1;
                }
                buf.drain(..cut);
            }
        };
        let stop = async move {
            let _ = kill_rx.await;
            "stopped".to_string()
        };
        let result = drive(&mut child, &mut emit, stop).await;
        *lock(&task_exit) = Some(match result {
            Ok(Some(code)) => format!("exited with code {code}"),
            Ok(None) => "exited".into(),
            Err(reason) => reason,
        });
    });

    lock(&BACKGROUND).insert(
        id,
        Background { command: script.clone(), unread: unread.clone(), exit: exit.clone(), kill: Some(kill_tx) },
    );

    tokio::time::sleep(Duration::from_millis(1500)).await;
    let early = std::mem::take(&mut *lock(&unread));
    let status = lock(&exit).clone().unwrap_or_else(|| "running".into());
    Ok(format!(
        "Started background process {id} ({status}): {script}\n{}\nRead more with command_output(id={id}); stop it with stop_command(id={id}).",
        tail(early.trim_end(), MAX_OUTPUT)
    ))
}

async fn command_output(input: &Value) -> Result<String, String> {
    let id = input["id"].as_u64().ok_or("Missing integer argument 'id'")? as u32;
    let (command, unread, exit) = {
        let procs = lock(&BACKGROUND);
        let p = procs.get(&id).ok_or_else(|| format!("No background process {id}"))?;
        (p.command.clone(), p.unread.clone(), p.exit.clone())
    };
    let wait = input["wait_secs"].as_u64().unwrap_or(0).min(30);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(wait);
    while lock(&exit).is_none() && tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let text = std::mem::take(&mut *lock(&unread));
    let status = lock(&exit).clone().unwrap_or_else(|| "running".into());
    Ok(format!(
        "process {id} ({status}): {command}\n{}",
        if text.trim().is_empty() { "(no new output)".to_string() } else { tail(text.trim_end(), MAX_OUTPUT) }
    ))
}

fn stop_command(input: &Value) -> Result<String, String> {
    let id = input["id"].as_u64().ok_or("Missing integer argument 'id'")? as u32;
    let mut procs = lock(&BACKGROUND);
    let p = procs.get_mut(&id).ok_or_else(|| format!("No background process {id}"))?;
    match p.kill.take() {
        Some(tx) => {
            let _ = tx.send(());
            Ok(format!("Stopping process {id}"))
        }
        None => Ok(format!("Process {id} was already stopped")),
    }
}

fn html_to_text(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len() / 2);
    let mut i = 0;
    while i < html.len() {
        if lower[i..].starts_with("<script") || lower[i..].starts_with("<style") || lower[i..].starts_with("<noscript") {
            let tag = if lower[i..].starts_with("<script") {
                "</script>"
            } else if lower[i..].starts_with("<style") {
                "</style>"
            } else {
                "</noscript>"
            };
            i = lower[i..].find(tag).map(|p| i + p + tag.len()).unwrap_or(html.len());
            continue;
        }
        if html[i..].starts_with('<') {
            let end = html[i..].find('>').map(|p| i + p + 1).unwrap_or(html.len());
            let tag = &lower[i..end];
            if ["<br", "</p", "<p", "</div", "</li", "<li", "</h", "<h1", "<h2", "<h3", "<tr", "</tr", "<pre", "</pre"]
                .iter()
                .any(|t| tag.starts_with(t))
            {
                out.push('\n');
            }
            if tag.starts_with("<li") {
                out.push_str("- ");
            }
            i = end;
            continue;
        }
        let next = html[i..].find('<').map(|p| i + p).unwrap_or(html.len());
        out.push_str(&html[i..next]);
        i = next;
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&amp;", "&");
    let mut result = String::new();
    let mut blank = 0;
    for line in decoded.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        result.push_str(&line);
        result.push('\n');
    }
    result.trim().to_string()
}

async fn web_fetch(input: &Value) -> Result<String, String> {
    let url = str_arg(input, "url")?.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Only http and https URLs are supported".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("Mozilla/5.0 (compatible; PyreIDE-Agent)")
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let mut bytes = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > 5_000_000 {
            break;
        }
    }
    let raw = String::from_utf8_lossy(&bytes);
    let text = if content_type.contains("html") || raw.trim_start().starts_with('<') {
        html_to_text(&raw)
    } else {
        raw.to_string()
    };
    let mut text: String = text.chars().take(MAX_FETCH).collect();
    if text.len() >= MAX_FETCH {
        text.push_str("\n[truncated]");
    }
    if !status.is_success() {
        return Err(format!("HTTP {status}\n{text}"));
    }
    Ok(format!("{url} ({status})\n\n{text}"))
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

    #[test]
    fn html_is_flattened() {
        let text = html_to_text("<html><style>x{}</style><h1>Title</h1><p>a &amp; b</p><script>evil()</script><ul><li>one</li></ul></html>");
        assert!(text.contains("Title"));
        assert!(text.contains("a & b"));
        assert!(text.contains("- one"));
        assert!(!text.contains("evil"));
    }

    #[test]
    fn scopes_filter_tools() {
        let perms = Permissions::default();
        let names = |scope| specs(&perms, scope, &[]).into_iter().map(|t| t.name).collect::<Vec<_>>();
        assert!(names(Scope::Main).contains(&"edit_file".to_string()));
        assert!(!names(Scope::Plan).contains(&"edit_file".to_string()));
        assert!(!names(Scope::SubAgent).contains(&"task".to_string()));
    }
}
