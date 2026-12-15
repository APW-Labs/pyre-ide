use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

use super::config::{Profile, ProviderKind};

pub const SUMMARY_PREFIX: &str =
    "This conversation continues from an earlier session that was compacted to save context. Summary of everything so far:";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub input: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "role", rename_all = "snake_case")]
pub enum Message {
    User { text: String },
    Summary { text: String },
    Assistant { text: String, tool_calls: Vec<ToolCall> },
    ToolResult { id: String, content: String, is_error: bool },
}

pub struct ToolSpec {
    pub name: &'static str,
    pub description: &'static str,
    pub schema: Value,
}

pub enum StreamEvent {
    Text(String),
    Thinking(String),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ModelInfo {
    pub id: String,
    #[serde(default)]
    pub context_window: Option<u64>,
}

#[derive(Default)]
pub struct Turn {
    pub text: String,
    pub thinking: String,
    pub tool_calls: Vec<ToolCall>,
    pub stop_reason: Option<String>,
    pub input_tokens: u64,
    pub output_tokens: u64,
}

pub type Sink<'a> = &'a mut (dyn FnMut(StreamEvent) + Send);

pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .unwrap_or_default()
}

pub async fn stream_turn(
    http: &reqwest::Client,
    profile: &Profile,
    key: Option<&str>,
    system: &str,
    history: &[Message],
    tools: &[ToolSpec],
    sink: Sink<'_>,
) -> Result<Turn, String> {
    match profile.provider {
        ProviderKind::Anthropic => anthropic_turn(http, profile, key, system, history, tools, sink).await,
        ProviderKind::Openai => openai_turn(http, profile, key, system, history, tools, sink).await,
    }
}

pub async fn list_models(
    http: &reqwest::Client,
    profile: &Profile,
    key: Option<&str>,
) -> Result<Vec<ModelInfo>, String> {
    let req = match profile.provider {
        ProviderKind::Anthropic => anthropic_request(http.get(anthropic_url(profile, "models")), key),
        ProviderKind::Openai => openai_request(http.get(openai_url(profile, "models")), key),
    };
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(http_error(resp).await);
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    let body: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let mut models: Vec<ModelInfo> = body["data"]
        .as_array()
        .or_else(|| body["models"].as_array())
        .map(|list| {
            list.iter()
                .filter_map(|m| {
                    let id = m["id"].as_str().or_else(|| m["name"].as_str())?;
                    let context_window = ["context_window", "context_length", "max_input_tokens", "max_context_length"]
                        .iter()
                        .find_map(|k| m[*k].as_u64())
                        .or_else(|| m["top_provider"]["context_length"].as_u64());
                    Some(ModelInfo { id: id.trim_start_matches("models/").to_string(), context_window })
                })
                .collect()
        })
        .unwrap_or_default();
    models.sort_by(|a, b| a.id.cmp(&b.id));
    models.dedup_by(|a, b| a.id == b.id);
    Ok(models)
}

async fn http_error(resp: reqwest::Response) -> String {
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    let detail = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| {
            v["error"]["message"]
                .as_str()
                .or_else(|| v["error"].as_str())
                .or_else(|| v["message"].as_str())
                .map(String::from)
        })
        .unwrap_or_else(|| body.chars().take(400).collect());
    format!("{status}: {detail}")
}

#[derive(Default)]
struct SseLines {
    buf: Vec<u8>,
}

impl SseLines {
    fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(chunk);
        let mut out = Vec::new();
        while let Some(pos) = self.buf.iter().position(|b| *b == b'\n') {
            let raw: Vec<u8> = self.buf.drain(..=pos).collect();
            let line = String::from_utf8_lossy(&raw);
            if let Some(data) = line.trim_end_matches(['\n', '\r']).strip_prefix("data:") {
                out.push(data.trim_start().to_string());
            }
        }
        out
    }
}

fn parse_args(raw: &str) -> Value {
    if raw.trim().is_empty() {
        return json!({});
    }
    serde_json::from_str(raw).unwrap_or_else(|_| json!({ "_unparsed_arguments": raw }))
}

fn anthropic_url(profile: &Profile, path: &str) -> String {
    let base = profile.base_url.trim_end_matches('/');
    if base.ends_with("/v1") {
        format!("{base}/{path}")
    } else {
        format!("{base}/v1/{path}")
    }
}

fn anthropic_request(req: reqwest::RequestBuilder, key: Option<&str>) -> reqwest::RequestBuilder {
    let req = req.header("anthropic-version", "2023-06-01");
    match key {
        Some(k) => req.header("x-api-key", k),
        None => req,
    }
}

fn anthropic_messages(history: &[Message]) -> Vec<Value> {
    fn push_user(out: &mut Vec<Value>, block: Value) {
        if let Some(last) = out.last_mut() {
            if last["role"] == "user" {
                if let Some(content) = last["content"].as_array_mut() {
                    content.push(block);
                    return;
                }
            }
        }
        out.push(json!({ "role": "user", "content": [block] }));
    }

    let mut out = Vec::new();
    for message in history {
        match message {
            Message::User { text } => push_user(&mut out, json!({ "type": "text", "text": text })),
            Message::Summary { text } => {
                push_user(&mut out, json!({ "type": "text", "text": format!("{SUMMARY_PREFIX}\n\n{text}") }))
            }
            Message::Assistant { text, tool_calls } => {
                let mut content = Vec::new();
                if !text.is_empty() {
                    content.push(json!({ "type": "text", "text": text }));
                }
                for call in tool_calls {
                    content.push(json!({
                        "type": "tool_use",
                        "id": call.id,
                        "name": call.name,
                        "input": if call.input.is_object() { call.input.clone() } else { json!({}) },
                    }));
                }
                if content.is_empty() {
                    content.push(json!({ "type": "text", "text": "(empty)" }));
                }
                out.push(json!({ "role": "assistant", "content": content }));
            }
            Message::ToolResult { id, content, is_error } => push_user(
                &mut out,
                json!({ "type": "tool_result", "tool_use_id": id, "content": content, "is_error": is_error }),
            ),
        }
    }
    out
}

async fn anthropic_turn(
    http: &reqwest::Client,
    profile: &Profile,
    key: Option<&str>,
    system: &str,
    history: &[Message],
    tools: &[ToolSpec],
    sink: Sink<'_>,
) -> Result<Turn, String> {
    let mut tool_defs: Vec<Value> = tools
        .iter()
        .map(|t| json!({ "name": t.name, "description": t.description, "input_schema": t.schema }))
        .collect();
    if let Some(last) = tool_defs.last_mut() {
        last["cache_control"] = json!({ "type": "ephemeral" });
    }

    let mut body = json!({
        "model": profile.model,
        "max_tokens": profile.max_tokens,
        "system": [{ "type": "text", "text": system, "cache_control": { "type": "ephemeral" } }],
        "messages": anthropic_messages(history),
        "stream": true,
    });
    if !tool_defs.is_empty() {
        body["tools"] = Value::Array(tool_defs);
    }

    let mut resp = anthropic_request(http.post(anthropic_url(profile, "messages")), key)
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(http_error(resp).await);
    }

    let mut turn = Turn::default();
    let mut pending: BTreeMap<u64, (String, String, String)> = BTreeMap::new();
    let mut sse = SseLines::default();

    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        for data in sse.push(&chunk) {
            let Ok(event) = serde_json::from_str::<Value>(&data) else { continue };
            let index = event["index"].as_u64().unwrap_or(0);
            match event["type"].as_str().unwrap_or("") {
                "message_start" => {
                    let usage = &event["message"]["usage"];
                    turn.input_tokens = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]
                        .iter()
                        .filter_map(|k| usage[*k].as_u64())
                        .sum();
                }
                "content_block_start" => {
                    let block = &event["content_block"];
                    if block["type"] == "tool_use" {
                        pending.insert(
                            index,
                            (
                                block["id"].as_str().unwrap_or_default().to_string(),
                                block["name"].as_str().unwrap_or_default().to_string(),
                                String::new(),
                            ),
                        );
                    }
                }
                "content_block_delta" => {
                    let delta = &event["delta"];
                    match delta["type"].as_str().unwrap_or("") {
                        "text_delta" => {
                            let text = delta["text"].as_str().unwrap_or_default();
                            turn.text.push_str(text);
                            sink(StreamEvent::Text(text.to_string()));
                        }
                        "thinking_delta" => {
                            let thinking = delta["thinking"].as_str().unwrap_or_default();
                            turn.thinking.push_str(thinking);
                            sink(StreamEvent::Thinking(thinking.to_string()));
                        }
                        "input_json_delta" => {
                            if let Some(entry) = pending.get_mut(&index) {
                                entry.2.push_str(delta["partial_json"].as_str().unwrap_or_default());
                            }
                        }
                        _ => {}
                    }
                }
                "content_block_stop" => {
                    if let Some((id, name, args)) = pending.remove(&index) {
                        turn.tool_calls.push(ToolCall { id, name, input: parse_args(&args) });
                    }
                }
                "message_delta" => {
                    if let Some(reason) = event["delta"]["stop_reason"].as_str() {
                        turn.stop_reason = Some(reason.to_string());
                    }
                    if let Some(out) = event["usage"]["output_tokens"].as_u64() {
                        turn.output_tokens = out;
                    }
                }
                "error" => {
                    return Err(event["error"]["message"].as_str().unwrap_or("Provider error").to_string());
                }
                _ => {}
            }
        }
    }
    Ok(turn)
}

fn openai_url(profile: &Profile, path: &str) -> String {
    format!("{}/{path}", profile.base_url.trim_end_matches('/'))
}

fn openai_request(req: reqwest::RequestBuilder, key: Option<&str>) -> reqwest::RequestBuilder {
    match key {
        Some(k) => req.bearer_auth(k),
        None => req,
    }
}

fn openai_messages(system: &str, history: &[Message]) -> Vec<Value> {
    let mut out = vec![json!({ "role": "system", "content": system })];
    for message in history {
        out.push(match message {
            Message::User { text } => json!({ "role": "user", "content": text }),
            Message::Summary { text } => json!({ "role": "user", "content": format!("{SUMMARY_PREFIX}\n\n{text}") }),
            Message::Assistant { text, tool_calls } => {
                let mut msg = json!({ "role": "assistant", "content": text });
                if !tool_calls.is_empty() {
                    msg["tool_calls"] = tool_calls
                        .iter()
                        .map(|c| {
                            json!({
                                "id": c.id,
                                "type": "function",
                                "function": { "name": c.name, "arguments": c.input.to_string() },
                            })
                        })
                        .collect();
                }
                msg
            }
            Message::ToolResult { id, content, .. } => {
                json!({ "role": "tool", "tool_call_id": id, "content": content })
            }
        });
    }
    out
}

async fn openai_turn(
    http: &reqwest::Client,
    profile: &Profile,
    key: Option<&str>,
    system: &str,
    history: &[Message],
    tools: &[ToolSpec],
    sink: Sink<'_>,
) -> Result<Turn, String> {
    let mut body = json!({
        "model": profile.model,
        "messages": openai_messages(system, history),
        "stream": true,
        "stream_options": { "include_usage": true },
    });
    if !tools.is_empty() {
        body["tools"] = tools
            .iter()
            .map(|t| {
                json!({
                    "type": "function",
                    "function": { "name": t.name, "description": t.description, "parameters": t.schema },
                })
            })
            .collect();
    }

    let mut resp = openai_request(http.post(openai_url(profile, "chat/completions")), key)
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(http_error(resp).await);
    }

    let mut turn = Turn::default();
    let mut calls: BTreeMap<u64, (String, String, String)> = BTreeMap::new();
    let mut sse = SseLines::default();

    'stream: while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        for data in sse.push(&chunk) {
            if data == "[DONE]" {
                break 'stream;
            }
            let Ok(event) = serde_json::from_str::<Value>(&data) else { continue };
            if let Some(message) = event["error"]["message"].as_str() {
                return Err(message.to_string());
            }
            if let Some(prompt) = event["usage"]["prompt_tokens"].as_u64() {
                turn.input_tokens = prompt;
                turn.output_tokens = event["usage"]["completion_tokens"].as_u64().unwrap_or(0);
            }
            let choice = &event["choices"][0];
            if let Some(reason) = choice["finish_reason"].as_str() {
                turn.stop_reason = Some(reason.to_string());
            }
            let delta = &choice["delta"];
            if let Some(text) = delta["content"].as_str().filter(|t| !t.is_empty()) {
                turn.text.push_str(text);
                sink(StreamEvent::Text(text.to_string()));
            }
            if let Some(thinking) = delta["reasoning_content"]
                .as_str()
                .or_else(|| delta["reasoning"].as_str())
                .filter(|t| !t.is_empty())
            {
                turn.thinking.push_str(thinking);
                sink(StreamEvent::Thinking(thinking.to_string()));
            }
            for call in delta["tool_calls"].as_array().into_iter().flatten() {
                let id = call["id"].as_str().filter(|s| !s.is_empty());
                let index = call["index"].as_u64().unwrap_or_else(|| {
                    let known = id.is_some_and(|id| calls.values().any(|c| c.0 == id));
                    if id.is_some() && !known {
                        calls.len() as u64
                    } else {
                        calls.len().saturating_sub(1) as u64
                    }
                });
                let entry = calls.entry(index).or_default();
                if let Some(id) = id {
                    entry.0 = id.to_string();
                }
                if let Some(name) = call["function"]["name"].as_str() {
                    entry.1.push_str(name);
                }
                if let Some(args) = call["function"]["arguments"].as_str() {
                    entry.2.push_str(args);
                }
            }
        }
    }

    turn.tool_calls = calls
        .into_values()
        .enumerate()
        .filter(|(_, (_, name, _))| !name.is_empty())
        .map(|(i, (id, name, args))| ToolCall {
            id: if id.is_empty() { format!("call_{i}") } else { id },
            name,
            input: parse_args(&args),
        })
        .collect();
    Ok(turn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_lines_split_across_chunks() {
        let mut sse = SseLines::default();
        assert!(sse.push(b"event: x\ndata: {\"a\"").is_empty());
        assert_eq!(sse.push(b":1}\r\n\ndata: [DONE]\n"), vec!["{\"a\":1}", "[DONE]"]);
    }

    #[test]
    fn anthropic_merges_tool_results_into_one_user_turn() {
        let history = vec![
            Message::User { text: "hi".into() },
            Message::Assistant {
                text: String::new(),
                tool_calls: vec![
                    ToolCall { id: "a".into(), name: "read_file".into(), input: json!({}) },
                    ToolCall { id: "b".into(), name: "read_file".into(), input: json!({}) },
                ],
            },
            Message::ToolResult { id: "a".into(), content: "1".into(), is_error: false },
            Message::ToolResult { id: "b".into(), content: "2".into(), is_error: false },
        ];
        let msgs = anthropic_messages(&history);
        assert_eq!(msgs.len(), 3);
        assert_eq!(msgs[2]["content"].as_array().map(Vec::len), Some(2));
    }
}
