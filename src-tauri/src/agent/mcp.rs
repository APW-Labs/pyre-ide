use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

use super::config::{self, McpServer};
use super::provider::ToolSpec;

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct Client {
    signature: String,
    stdin: AsyncMutex<ChildStdin>,
    pending: Pending,
    next_id: AtomicU64,
    tools: Vec<ToolSpec>,
    originals: HashMap<String, String>,
    _child: Mutex<Child>,
}

static CLIENTS: LazyLock<AsyncMutex<HashMap<String, Arc<Client>>>> = LazyLock::new(Default::default);
static ERRORS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn slug(name: &str) -> String {
    name.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
        .collect()
}

fn tool_name(server: &str, tool: &str) -> String {
    format!("mcp__{}__{}", slug(server), slug(tool)).chars().take(64).collect()
}

fn signature(server: &McpServer) -> String {
    serde_json::to_string(&(&server.command, &server.args, &server.env)).unwrap_or_default()
}

impl Client {
    async fn write(&self, message: Value) -> Result<(), String> {
        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(format!("{message}\n").as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        stdin.flush().await.map_err(|e| e.to_string())
    }

    async fn request(&self, method: &str, params: Value, secs: u64) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        lock(&self.pending).insert(id, tx);
        self.write(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await?;
        match tokio::time::timeout(Duration::from_secs(secs), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err("MCP server closed the connection".into()),
            Err(_) => {
                lock(&self.pending).remove(&id);
                Err(format!("MCP request '{method}' timed out after {secs}s"))
            }
        }
    }
}

async fn start(server: &McpServer) -> Result<Client, String> {
    let mut cmd = if cfg!(windows) {
        let mut c = crate::command("cmd");
        c.arg("/C").arg(&server.command).args(&server.args);
        c
    } else {
        let mut c = crate::command(&server.command);
        c.args(&server.args);
        c
    };
    cmd.envs(&server.env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| format!("Could not start '{}': {e}", server.command))?;
    let stdin = child.stdin.take().ok_or("No stdin")?;
    let stdout = child.stdout.take().ok_or("No stdout")?;
    let stderr = child.stderr.take().ok_or("No stderr")?;

    let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
    let reader_pending = pending.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
            let Some(id) = message["id"].as_u64() else { continue };
            if message.get("method").is_some() {
                continue;
            }
            if let Some(tx) = lock(&reader_pending).remove(&id) {
                let result = match message.get("error") {
                    Some(error) => Err(error["message"].as_str().unwrap_or("MCP error").to_string()),
                    None => Ok(message["result"].clone()),
                };
                let _ = tx.send(result);
            }
        }
        for (_, tx) in lock(&reader_pending).drain() {
            let _ = tx.send(Err("MCP server exited".into()));
        }
    });

    let stderr_tail = Arc::new(Mutex::new(String::new()));
    let tail_writer = stderr_tail.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let mut tail = lock(&tail_writer);
            tail.push_str(&line);
            tail.push('\n');
            if tail.len() > 4000 {
                let mut cut = tail.len() - 2000;
                while !tail.is_char_boundary(cut) {
                    cut += 1;
                }
                tail.drain(..cut);
            }
        }
    });

    let mut client = Client {
        signature: signature(server),
        stdin: AsyncMutex::new(stdin),
        pending,
        next_id: AtomicU64::new(1),
        tools: Vec::new(),
        originals: HashMap::new(),
        _child: Mutex::new(child),
    };
    let with_stderr = |e: String| {
        let tail = lock(&stderr_tail).trim().to_string();
        if tail.is_empty() { e } else { format!("{e}\n{tail}") }
    };

    client
        .request(
            "initialize",
            json!({
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": { "name": "pyre-ide", "version": env!("CARGO_PKG_VERSION") },
            }),
            45,
        )
        .await
        .map_err(with_stderr)?;
    client
        .write(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
        .await
        .map_err(with_stderr)?;
    let listed = client.request("tools/list", json!({}), 30).await.map_err(with_stderr)?;

    for tool in listed["tools"].as_array().into_iter().flatten() {
        let Some(original) = tool["name"].as_str() else { continue };
        let name = tool_name(&server.name, original);
        let schema = if tool["inputSchema"].is_object() {
            tool["inputSchema"].clone()
        } else {
            json!({ "type": "object", "properties": {} })
        };
        client.originals.insert(name.clone(), original.to_string());
        client.tools.push(ToolSpec {
            name,
            description: format!(
                "[MCP: {}] {}",
                server.name,
                tool["description"].as_str().unwrap_or("No description")
            ),
            schema,
        });
    }
    Ok(client)
}

pub async fn sync(servers: &[McpServer]) -> Vec<ToolSpec> {
    let mut clients = CLIENTS.lock().await;
    clients.retain(|name, client| {
        servers
            .iter()
            .any(|s| s.enabled && &s.name == name && signature(s) == client.signature)
    });
    for server in servers.iter().filter(|s| s.enabled && !s.name.trim().is_empty()) {
        if clients.contains_key(&server.name) {
            continue;
        }
        match start(server).await {
            Ok(client) => {
                lock(&ERRORS).remove(&server.name);
                clients.insert(server.name.clone(), Arc::new(client));
            }
            Err(e) => {
                lock(&ERRORS).insert(server.name.clone(), e);
            }
        }
    }
    clients.values().flat_map(|c| c.tools.iter().cloned()).collect()
}

pub async fn call(name: &str, arguments: Value) -> Result<String, String> {
    let client = {
        let clients = CLIENTS.lock().await;
        clients
            .values()
            .find(|c| c.originals.contains_key(name))
            .cloned()
            .ok_or_else(|| format!("MCP tool '{name}' is not available"))?
    };
    let original = client.originals.get(name).cloned().unwrap_or_default();
    let arguments = if arguments.is_object() { arguments } else { json!({}) };
    let result = client
        .request("tools/call", json!({ "name": original, "arguments": arguments }), 300)
        .await?;
    let text = result["content"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|part| match part["type"].as_str().unwrap_or("") {
            "text" => part["text"].as_str().unwrap_or("").to_string(),
            "image" => format!("[image {}]", part["mimeType"].as_str().unwrap_or("")),
            "resource" => part["resource"]["text"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| format!("[resource {}]", part["resource"]["uri"].as_str().unwrap_or(""))),
            other => format!("[{other}]"),
        })
        .collect::<Vec<_>>()
        .join("\n");
    let text = if text.is_empty() { result.to_string() } else { text };
    if result["isError"].as_bool().unwrap_or(false) {
        Err(text)
    } else {
        Ok(text)
    }
}

#[derive(Serialize)]
pub struct McpStatus {
    name: String,
    enabled: bool,
    running: bool,
    tools: Vec<String>,
    error: Option<String>,
}

#[tauri::command]
pub async fn agent_mcp_status() -> Result<Vec<McpStatus>, String> {
    let servers = config::read().mcp_servers;
    sync(&servers).await;
    let clients = CLIENTS.lock().await;
    let errors = lock(&ERRORS);
    Ok(servers
        .iter()
        .map(|s| {
            let client = clients.get(&s.name);
            McpStatus {
                name: s.name.clone(),
                enabled: s.enabled,
                running: client.is_some(),
                tools: client
                    .map(|c| c.originals.values().cloned().collect())
                    .unwrap_or_default(),
                error: if s.enabled { errors.get(&s.name).cloned() } else { None },
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_names_are_api_safe() {
        assert_eq!(tool_name("my server", "read.file"), "mcp__my_server__read_file");
        assert!(tool_name(&"x".repeat(80), "y").len() <= 64);
    }
}
