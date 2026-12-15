pub mod config;
pub mod provider;
pub mod session;
pub mod tools;

use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

use config::{PermissionMode, Profile};
use provider::{Message, StreamEvent, ToolCall};
use tools::Category;

const INSTRUCTION_FILES: &[&str] = &["AGENTS.md", "CLAUDE.md"];
const MAX_INSTRUCTIONS: usize = 40_000;

type Shared<T> = Arc<Mutex<T>>;

#[derive(Default)]
pub struct AgentState {
    sessions: Shared<HashMap<String, Session>>,
    approvals: Shared<HashMap<String, oneshot::Sender<Decision>>>,
}

#[derive(Default)]
struct Session {
    history: Vec<Message>,
    allowed: HashSet<Category>,
    running: bool,
    task: Option<tokio::task::AbortHandle>,
}

struct Decision {
    allow: bool,
    always: bool,
    feedback: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum AgentEvent {
    Text { session: String, delta: String },
    Thinking { session: String, delta: String },
    ToolStart { session: String, id: String, name: String, input: Value },
    Approval { session: String, id: String, name: String, input: Value },
    ToolEnd { session: String, id: String, output: String, is_error: bool },
    FileChanged { session: String, path: String },
    Usage { session: String, input_tokens: u64, output_tokens: u64 },
    Done { session: String, stop_reason: Option<String> },
    Error { session: String, message: String },
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn emit(app: &AppHandle, event: AgentEvent) {
    let _ = app.emit("agent-event", event);
}

fn read_capped(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some(text.chars().take(MAX_INSTRUCTIONS).collect())
}

fn project_instructions(root: &Path) -> Option<(PathBuf, String)> {
    INSTRUCTION_FILES.iter().find_map(|name| {
        let path = root.join(name);
        read_capped(&path).map(|text| (path, text))
    })
}

fn global_instructions_path() -> PathBuf {
    crate::projects::home_directory().join(".pyre-ide").join("AGENTS.md")
}

fn system_prompt(root: &Path, config: &config::AgentConfig) -> String {
    let mut prompt = format!(
        "You are Pyre Agent, an autonomous coding agent inside Pyre IDE, working in the user's project.\n\n\
         Environment:\n- OS: {os}\n- Shell for run_command: {shell}\n- Project root: {root}\n\n\
         Guidelines:\n\
         - Explore with list_dir, find_files, search and read_file before changing anything. Read a file before editing it.\n\
         - Make the smallest change that fully solves the task and follow the project's existing style.\n\
         - Paths are relative to the project root; nothing outside it is reachable.\n\
         - Prefer edit_file for existing files; use write_file for new files or full rewrites.\n\
         - After changing code, run the project's tests or checks with run_command when they exist.\n\
         - If the user rejects an action, do not retry it; adjust the plan or ask.\n\
         - Keep replies short, use Markdown, and cite code as path:line.\n",
        os = std::env::consts::OS,
        shell = tools::shell_name(),
        root = root.display(),
    );
    if config.permissions.edit == PermissionMode::Off {
        prompt.push_str("- File editing is disabled: describe changes as diffs instead of applying them.\n");
    }
    if config.permissions.terminal == PermissionMode::Off {
        prompt.push_str("- Running commands is disabled: tell the user which commands to run.\n");
    }
    let global = read_capped(&global_instructions_path())
        .or_else(|| Some(config.global_instructions.trim().to_string()).filter(|s| !s.is_empty()));
    if let Some(text) = global {
        prompt.push_str(&format!("\n# User instructions\n\n{text}\n"));
    }
    if let Some((path, text)) = project_instructions(root) {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        prompt.push_str(&format!("\n# Project instructions ({name})\n\n{text}\n"));
    }
    prompt
}

fn repair_history(history: &mut Vec<Message>) {
    let Some(pos) = history.iter().rposition(|m| matches!(m, Message::Assistant { .. })) else {
        return;
    };
    let Message::Assistant { tool_calls, .. } = &history[pos] else { return };
    let answered: HashSet<&str> = history[pos + 1..]
        .iter()
        .filter_map(|m| match m {
            Message::ToolResult { id, .. } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    let missing: Vec<String> = tool_calls
        .iter()
        .filter(|c| !answered.contains(c.id.as_str()))
        .map(|c| c.id.clone())
        .collect();
    for id in missing {
        history.push(Message::ToolResult { id, content: "Cancelled by the user.".into(), is_error: true });
    }
}

struct Run {
    app: AppHandle,
    sessions: Shared<HashMap<String, Session>>,
    approvals: Shared<HashMap<String, oneshot::Sender<Decision>>>,
    session: String,
    root: PathBuf,
    profile: Profile,
    key: Option<String>,
}

impl Run {
    fn with_session<R>(&self, f: impl FnOnce(&mut Session) -> R) -> R {
        let mut sessions = lock(&self.sessions);
        f(sessions.entry(self.session.clone()).or_default())
    }

    async fn execute(self) {
        let http = provider::client();
        let mut stop_reason = None;
        let max_steps = config::read().max_steps.max(1);

        for step in 0..max_steps {
            let config = config::read();
            let system = system_prompt(&self.root, &config);
            let specs = tools::specs(&config.permissions);
            let history = self.with_session(|s| s.history.clone());

            let app = self.app.clone();
            let session = self.session.clone();
            let mut sink = move |event: StreamEvent| {
                let session = session.clone();
                emit(
                    &app,
                    match event {
                        StreamEvent::Text(delta) => AgentEvent::Text { session, delta },
                        StreamEvent::Thinking(delta) => AgentEvent::Thinking { session, delta },
                    },
                );
            };

            let turn = match provider::stream_turn(
                &http,
                &self.profile,
                self.key.as_deref(),
                &system,
                &history,
                &specs,
                &mut sink,
            )
            .await
            {
                Ok(turn) => turn,
                Err(message) => {
                    emit(&self.app, AgentEvent::Error { session: self.session.clone(), message });
                    stop_reason = Some("error".into());
                    break;
                }
            };

            emit(
                &self.app,
                AgentEvent::Usage {
                    session: self.session.clone(),
                    input_tokens: turn.input_tokens,
                    output_tokens: turn.output_tokens,
                },
            );
            stop_reason = turn.stop_reason.clone();
            let calls = turn.tool_calls.clone();
            self.with_session(|s| {
                s.history.push(Message::Assistant { text: turn.text, tool_calls: turn.tool_calls })
            });
            if calls.is_empty() {
                break;
            }

            for call in &calls {
                emit(
                    &self.app,
                    AgentEvent::ToolStart {
                        session: self.session.clone(),
                        id: call.id.clone(),
                        name: call.name.clone(),
                        input: call.input.clone(),
                    },
                );
                let (output, is_error) = self.run_tool(call, &config).await;
                emit(
                    &self.app,
                    AgentEvent::ToolEnd {
                        session: self.session.clone(),
                        id: call.id.clone(),
                        output: output.clone(),
                        is_error,
                    },
                );
                self.with_session(|s| {
                    s.history.push(Message::ToolResult { id: call.id.clone(), content: output, is_error })
                });
            }

            if step + 1 == max_steps {
                emit(
                    &self.app,
                    AgentEvent::Error {
                        session: self.session.clone(),
                        message: format!("Stopped after {max_steps} steps. Send a message to continue."),
                    },
                );
                stop_reason = Some("max_steps".into());
            }
        }

        self.with_session(|s| {
            s.running = false;
            s.task = None;
        });
        emit(&self.app, AgentEvent::Done { session: self.session.clone(), stop_reason });
    }

    async fn run_tool(&self, call: &ToolCall, config: &config::AgentConfig) -> (String, bool) {
        let category = tools::category(&call.name);
        let mut mode = tools::mode_for(&config.permissions, category);
        if mode == PermissionMode::Ask && self.with_session(|s| s.allowed.contains(&category)) {
            mode = PermissionMode::Auto;
        }

        match mode {
            PermissionMode::Off => {
                return ("This action is disabled by the user's permission settings.".into(), true);
            }
            PermissionMode::Ask => {
                let approval_id = format!("{}:{}", self.session, call.id);
                let (tx, rx) = oneshot::channel();
                lock(&self.approvals).insert(approval_id.clone(), tx);
                emit(
                    &self.app,
                    AgentEvent::Approval {
                        session: self.session.clone(),
                        id: approval_id,
                        name: call.name.clone(),
                        input: call.input.clone(),
                    },
                );
                let decision = rx.await.unwrap_or(Decision { allow: false, always: false, feedback: None });
                if decision.allow && decision.always {
                    self.with_session(|s| s.allowed.insert(category));
                }
                if !decision.allow {
                    let mut message = String::from("The user rejected this action.");
                    match decision.feedback.as_deref().map(str::trim).filter(|f| !f.is_empty()) {
                        Some(feedback) => message.push_str(&format!(" Their feedback: {feedback}")),
                        None => message.push_str(" Do not retry it; choose another approach or ask the user."),
                    }
                    return (message, true);
                }
            }
            PermissionMode::Auto => {}
        }

        match tools::execute(&self.root, call).await {
            Ok(output) => {
                if let Some(path) = tools::touched_path(&self.root, call) {
                    emit(&self.app, AgentEvent::FileChanged { session: self.session.clone(), path });
                }
                (output, false)
            }
            Err(error) => (error, true),
        }
    }
}

fn clear_approvals(state: &AgentState, session: &str) {
    let prefix = format!("{session}:");
    lock(&state.approvals).retain(|id, _| !id.starts_with(&prefix));
}

fn stop_session(state: &AgentState, session: &str) -> bool {
    clear_approvals(state, session);
    let mut sessions = lock(&state.sessions);
    let Some(s) = sessions.get_mut(session) else { return false };
    let was_running = s.running;
    if let Some(task) = s.task.take() {
        task.abort();
    }
    s.running = false;
    was_running
}

#[tauri::command]
pub async fn agent_send(
    app: AppHandle,
    state: State<'_, AgentState>,
    session_id: String,
    root_path: String,
    text: String,
) -> Result<(), String> {
    let root = PathBuf::from(&root_path);
    if root_path.trim().is_empty() || !root.is_dir() {
        return Err("Open a project folder first.".into());
    }
    let config = config::read();
    let profile = config
        .active()
        .cloned()
        .ok_or("No agent profile selected. Add one in the agent settings.")?;
    if profile.model.trim().is_empty() {
        return Err(format!("Profile '{}' has no model set.", profile.name));
    }
    let key = config::get_key(&profile.id);
    if key.is_none() && profile.provider == config::ProviderKind::Anthropic {
        return Err(format!("Profile '{}' has no API key.", profile.name));
    }

    {
        let mut sessions = lock(&state.sessions);
        let session = sessions.entry(session_id.clone()).or_default();
        if session.running {
            return Err("The agent is still working. Stop it or wait.".into());
        }
        repair_history(&mut session.history);
        session.history.push(Message::User { text });
        session.running = true;
    }

    let run = Run {
        app,
        sessions: state.sessions.clone(),
        approvals: state.approvals.clone(),
        session: session_id.clone(),
        root,
        profile,
        key,
    };
    let handle = tokio::spawn(run.execute());
    if let Some(s) = lock(&state.sessions).get_mut(&session_id) {
        if s.running {
            s.task = Some(handle.abort_handle());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn agent_cancel(app: AppHandle, state: State<'_, AgentState>, session_id: String) -> Result<(), String> {
    if stop_session(&state, &session_id) {
        emit(&app, AgentEvent::Done { session: session_id, stop_reason: Some("cancelled".into()) });
    }
    Ok(())
}

#[tauri::command]
pub async fn agent_reset(state: State<'_, AgentState>, session_id: String) -> Result<(), String> {
    stop_session(&state, &session_id);
    lock(&state.sessions).remove(&session_id);
    Ok(())
}

#[tauri::command]
pub async fn agent_respond(
    state: State<'_, AgentState>,
    approval_id: String,
    allow: bool,
    always: bool,
    feedback: Option<String>,
) -> Result<(), String> {
    let sender = lock(&state.approvals)
        .remove(&approval_id)
        .ok_or("This approval is no longer pending.")?;
    let _ = sender.send(Decision { allow, always, feedback });
    Ok(())
}

#[tauri::command]
pub async fn agent_list_models(profile: Profile, key: Option<String>) -> Result<Vec<provider::ModelInfo>, String> {
    let key = key.filter(|k| !k.trim().is_empty()).or_else(|| config::get_key(&profile.id));
    provider::list_models(&provider::client(), &profile, key.as_deref()).await
}

#[derive(Serialize)]
pub struct InstructionFiles {
    project: Option<String>,
    project_candidate: String,
    global: String,
    global_exists: bool,
}

#[tauri::command]
pub async fn agent_instruction_files(root_path: String) -> Result<InstructionFiles, String> {
    let root = PathBuf::from(&root_path);
    let global = global_instructions_path();
    Ok(InstructionFiles {
        project: project_instructions(&root).map(|(p, _)| p.to_string_lossy().to_string()),
        project_candidate: root.join(INSTRUCTION_FILES[0]).to_string_lossy().to_string(),
        global_exists: global.exists(),
        global: global.to_string_lossy().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn repair_fills_unanswered_tool_calls() {
        let mut history = vec![
            Message::User { text: "go".into() },
            Message::Assistant {
                text: String::new(),
                tool_calls: vec![
                    ToolCall { id: "a".into(), name: "list_dir".into(), input: json!({}) },
                    ToolCall { id: "b".into(), name: "list_dir".into(), input: json!({}) },
                ],
            },
            Message::ToolResult { id: "a".into(), content: "ok".into(), is_error: false },
        ];
        repair_history(&mut history);
        assert_eq!(history.len(), 4);
        assert!(matches!(&history[3], Message::ToolResult { id, is_error: true, .. } if id == "b"));
    }
}
