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
use session::{Entry, Stored, Todo, TurnMark};
use tools::Category;

const INSTRUCTION_FILES: &[&str] = &["AGENTS.md", "CLAUDE.md"];
const MAX_INSTRUCTIONS: usize = 40_000;
const AUTO_COMPACT_PERCENT: u64 = 85;

const COMPACT_PROMPT: &str = "Summarize this conversation so the work can continue in a fresh context. \
Do not call any tools. Write plain Markdown with these sections:\n\
1. Goal: what the user wants, including constraints and preferences they stated.\n\
2. Progress: what has been done, decisions made and why.\n\
3. Files: every file read, created or modified, with the relevant details (function names, important lines).\n\
4. Open issues: errors, failing checks, unanswered questions.\n\
5. Next steps: exactly what to do next.\n\
Be specific and complete; this summary replaces the full history.";

type Shared<T> = Arc<Mutex<T>>;

#[derive(Default)]
pub struct AgentState {
    sessions: Shared<HashMap<String, Session>>,
    approvals: Shared<HashMap<String, oneshot::Sender<Decision>>>,
}

#[derive(Default)]
struct Session {
    data: Stored,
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
    WorkspaceChanged { session: String },
    Todos { session: String, todos: Vec<Todo> },
    Context { session: String, used: u64, window: u64, output_tokens: u64 },
    Compacting { session: String },
    Compacted { session: String, summary: String },
    Title { session: String, title: String },
    Done { session: String, stop_reason: Option<String> },
    Error { session: String, message: String },
}

#[derive(Serialize)]
pub struct SessionView {
    id: String,
    title: String,
    transcript: Vec<Entry>,
    todos: Vec<Todo>,
    context_tokens: u64,
    context_window: u64,
    running: bool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn emit(app: &AppHandle, event: AgentEvent) {
    let _ = app.emit("agent-event", event);
}

fn ensure_loaded<'a>(map: &'a mut HashMap<String, Session>, id: &str) -> &'a mut Session {
    map.entry(id.to_string()).or_insert_with(|| Session {
        data: session::load(id).unwrap_or_else(|| Stored {
            id: id.to_string(),
            created: session::now_secs(),
            ..Default::default()
        }),
        ..Default::default()
    })
}

fn view(s: &Session, context_window: u64) -> SessionView {
    SessionView {
        id: s.data.id.clone(),
        title: s.data.title.clone(),
        transcript: s.data.transcript.clone(),
        todos: s.data.todos.clone(),
        context_tokens: s.data.context_tokens,
        context_window,
        running: s.running,
    }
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

fn system_prompt(root: &Path, config: &config::AgentConfig, plan: bool) -> String {
    let mut prompt = format!(
        "You are Pyre Agent, an autonomous coding agent inside Pyre IDE, working in the user's project.\n\n\
         Environment:\n- OS: {os}\n- Shell for run_command: {shell}\n- Project root: {root}\n\n\
         Guidelines:\n\
         - Explore with list_dir, find_files, search and read_file before changing anything. Read a file before editing it.\n\
         - Make the smallest change that fully solves the task and follow the project's existing style.\n\
         - Paths are relative to the project root; nothing outside it is reachable.\n\
         - Prefer edit_file for existing files; use write_file for new files or full rewrites.\n\
         - For work with three or more steps, keep a checklist with update_plan and update it as you go.\n\
         - After changing code, run the project's tests or checks with run_command when they exist.\n\
         - If the user rejects an action, do not retry it; adjust the plan or ask.\n\
         - Keep replies short, use Markdown, and cite code as path:line.\n",
        os = std::env::consts::OS,
        shell = tools::shell_name(),
        root = root.display(),
    );
    if plan {
        prompt.push_str(
            "\nPLAN MODE is active. You can only read and search. Investigate what is needed, then reply with a \
             concise numbered plan: the files to change, what changes in each, and how to verify the result. \
             Record the steps with update_plan (all pending). Do not try to edit files or run commands. \
             Finish by asking the user to approve the plan.\n",
        );
    } else {
        if config.permissions.edit == PermissionMode::Off {
            prompt.push_str("- File editing is disabled: describe changes as diffs instead of applying them.\n");
        }
        if config.permissions.terminal == PermissionMode::Off {
            prompt.push_str("- Running commands is disabled: tell the user which commands to run.\n");
        }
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

fn estimate_tokens(system: &str, history: &[Message]) -> u64 {
    let chars = system.len() + serde_json::to_string(history).map(|s| s.len()).unwrap_or(0);
    (chars / 4) as u64
}

fn looks_like_overflow(message: &str) -> bool {
    let m = message.to_lowercase();
    [
        "context length",
        "context_length",
        "context window",
        "maximum context",
        "prompt is too long",
        "too many tokens",
        "reduce the length",
    ]
    .iter()
    .any(|needle| m.contains(needle))
}

fn update_tool_entry(stored: &mut Stored, id: &str, status: &str, output: Option<String>) {
    if let Some(Entry::Tool { status: s, output: o, .. }) = stored
        .transcript
        .iter_mut()
        .rev()
        .find(|e| matches!(e, Entry::Tool { id: tid, .. } if tid == id))
    {
        *s = status.to_string();
        if output.is_some() {
            *o = output;
        }
    }
}

fn persist(s: &mut Session) {
    s.data.updated = session::now_secs();
    let _ = session::save(&s.data);
}

struct Run {
    app: AppHandle,
    sessions: Shared<HashMap<String, Session>>,
    approvals: Shared<HashMap<String, oneshot::Sender<Decision>>>,
    session: String,
    root: PathBuf,
    profile: Profile,
    key: Option<String>,
    plan: bool,
}

impl Run {
    fn prepare(app: AppHandle, state: &AgentState, session: String, root_path: &str, plan: bool) -> Result<Self, String> {
        let root = PathBuf::from(root_path);
        if root_path.trim().is_empty() || !root.is_dir() {
            return Err("Open a project folder first.".into());
        }
        let profile = config::read()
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
        Ok(Self {
            app,
            sessions: state.sessions.clone(),
            approvals: state.approvals.clone(),
            session,
            root,
            profile,
            key,
            plan,
        })
    }

    fn with_session<R>(&self, f: impl FnOnce(&mut Session) -> R) -> R {
        let mut sessions = lock(&self.sessions);
        f(ensure_loaded(&mut sessions, &self.session))
    }

    fn emit(&self, event: AgentEvent) {
        emit(&self.app, event);
    }

    fn sid(&self) -> String {
        self.session.clone()
    }

    async fn compact(&self, http: &reqwest::Client) -> Result<(), String> {
        let history = self.with_session(|s| {
            repair_history(&mut s.data.history);
            s.data.history.clone()
        });
        if history.is_empty() {
            return Ok(());
        }
        self.emit(AgentEvent::Compacting { session: self.sid() });

        let mut request: Vec<Message> = history
            .into_iter()
            .map(|m| match m {
                Message::ToolResult { id, content, is_error } if content.len() > 2000 => {
                    let mut cut = 2000;
                    while !content.is_char_boundary(cut) {
                        cut -= 1;
                    }
                    Message::ToolResult { id, content: format!("{}\n[truncated]", &content[..cut]), is_error }
                }
                other => other,
            })
            .collect();
        request.push(Message::User { text: COMPACT_PROMPT.into() });

        let config = config::read();
        let specs = tools::specs(&config.permissions, self.plan);
        let mut sink = |_event: StreamEvent| {};
        let turn = provider::stream_turn(
            http,
            &self.profile,
            self.key.as_deref(),
            "You write precise hand-off summaries of coding sessions.",
            &request,
            &specs,
            &mut sink,
        )
        .await?;
        let summary = turn.text.trim().to_string();
        if summary.is_empty() {
            return Err("Compaction returned an empty summary".into());
        }

        let system = system_prompt(&self.root, &config, self.plan);
        let used = self.with_session(|s| {
            s.data.history = vec![Message::Summary { text: summary.clone() }];
            s.data.marks.clear();
            s.data.context_tokens = estimate_tokens(&system, &s.data.history);
            s.data.transcript.push(Entry::Compacted { summary: summary.clone() });
            persist(s);
            s.data.context_tokens
        });
        self.emit(AgentEvent::Compacted { session: self.sid(), summary });
        self.emit(AgentEvent::Context {
            session: self.sid(),
            used,
            window: self.profile.context_window(),
            output_tokens: 0,
        });
        Ok(())
    }

    async fn execute(self) {
        let http = provider::client();
        let window = self.profile.context_window();
        let max_steps = config::read().max_steps.max(1);
        let mut stop_reason = None;
        let mut retried_overflow = false;
        let mut step = 0;

        while step < max_steps {
            step += 1;
            let config = config::read();

            let used = self.with_session(|s| s.data.context_tokens);
            if used * 100 > window * AUTO_COMPACT_PERCENT {
                if let Err(message) = self.compact(&http).await {
                    self.fail(format!("Auto-compaction failed: {message}"));
                    stop_reason = Some("error".into());
                    break;
                }
            }

            let system = system_prompt(&self.root, &config, self.plan);
            let specs = tools::specs(&config.permissions, self.plan);
            let history = self.with_session(|s| s.data.history.clone());

            let app = self.app.clone();
            let session = self.sid();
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
                Err(message) if looks_like_overflow(&message) && !retried_overflow => {
                    retried_overflow = true;
                    step -= 1;
                    if let Err(e) = self.compact(&http).await {
                        self.fail(format!("{message}\nCompaction failed: {e}"));
                        stop_reason = Some("error".into());
                        break;
                    }
                    continue;
                }
                Err(message) => {
                    self.fail(message);
                    stop_reason = Some("error".into());
                    break;
                }
            };

            let used = if turn.input_tokens > 0 {
                turn.input_tokens + turn.output_tokens
            } else {
                estimate_tokens(&system, &history) + (turn.text.len() / 4) as u64
            };
            self.emit(AgentEvent::Context {
                session: self.sid(),
                used,
                window,
                output_tokens: turn.output_tokens,
            });
            stop_reason = turn.stop_reason.clone();
            let calls = turn.tool_calls.clone();
            self.with_session(|s| {
                s.data.context_tokens = used;
                if !turn.thinking.trim().is_empty() {
                    s.data.transcript.push(Entry::Thinking { text: turn.thinking.clone() });
                }
                if !turn.text.trim().is_empty() {
                    s.data.transcript.push(Entry::Assistant { text: turn.text.clone() });
                }
                s.data.history.push(Message::Assistant { text: turn.text, tool_calls: turn.tool_calls });
                persist(s);
            });
            if calls.is_empty() {
                break;
            }

            for call in &calls {
                self.with_session(|s| {
                    s.data.transcript.push(Entry::Tool {
                        id: call.id.clone(),
                        name: call.name.clone(),
                        input: call.input.clone(),
                        output: None,
                        status: "running".into(),
                    })
                });
                self.emit(AgentEvent::ToolStart {
                    session: self.sid(),
                    id: call.id.clone(),
                    name: call.name.clone(),
                    input: call.input.clone(),
                });
                let (output, is_error) = self.run_tool(call, &config).await;
                self.emit(AgentEvent::ToolEnd {
                    session: self.sid(),
                    id: call.id.clone(),
                    output: output.clone(),
                    is_error,
                });
                self.with_session(|s| {
                    update_tool_entry(&mut s.data, &call.id, if is_error { "error" } else { "done" }, Some(output.clone()));
                    s.data.history.push(Message::ToolResult { id: call.id.clone(), content: output, is_error });
                    persist(s);
                });
            }

            if step == max_steps {
                self.fail(format!("Paused after {max_steps} steps. Send a message to continue."));
                stop_reason = Some("max_steps".into());
            }
        }

        self.with_session(|s| {
            s.running = false;
            s.task = None;
            persist(s);
        });
        self.emit(AgentEvent::Done { session: self.sid(), stop_reason });
    }

    fn fail(&self, message: String) {
        self.with_session(|s| {
            s.data.transcript.push(Entry::Error { text: message.clone() });
            persist(s);
        });
        self.emit(AgentEvent::Error { session: self.sid(), message });
    }

    async fn run_tool(&self, call: &ToolCall, config: &config::AgentConfig) -> (String, bool) {
        if call.name == "update_plan" {
            let todos: Vec<Todo> = match serde_json::from_value(call.input["todos"].clone()) {
                Ok(todos) => todos,
                Err(e) => return (format!("Invalid todos: {e}"), true),
            };
            self.with_session(|s| {
                s.data.todos = todos.clone();
                persist(s);
            });
            self.emit(AgentEvent::Todos { session: self.sid(), todos });
            return ("Plan updated.".into(), false);
        }

        let category = tools::category(&call.name);
        if self.plan && category != Category::Read {
            return ("Plan mode is active: only reading tools are available. Present the plan instead.".into(), true);
        }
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
                self.with_session(|s| update_tool_entry(&mut s.data, &call.id, "approval", None));
                self.emit(AgentEvent::Approval {
                    session: self.sid(),
                    id: approval_id,
                    name: call.name.clone(),
                    input: call.input.clone(),
                });
                let decision = rx.await.unwrap_or(Decision { allow: false, always: false, feedback: None });
                self.with_session(|s| update_tool_entry(&mut s.data, &call.id, "running", None));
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

        if category == Category::Edit {
            if let Some(path) = call.input["path"].as_str().and_then(|p| tools::resolve(&self.root, p).ok()) {
                self.with_session(|s| session::record_checkpoint(&mut s.data, &path));
            }
        }

        let result = tools::execute(&self.root, call).await;
        if category == Category::Terminal {
            self.emit(AgentEvent::WorkspaceChanged { session: self.sid() });
        }
        match result {
            Ok(output) => {
                if let Some(path) = tools::touched_path(&self.root, call) {
                    self.emit(AgentEvent::FileChanged { session: self.sid(), path });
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
    for entry in s.data.transcript.iter_mut() {
        if let Entry::Tool { status, output, .. } = entry {
            if status == "running" || status == "approval" {
                *status = "error".into();
                *output = Some("Cancelled".into());
            }
        }
    }
    persist(s);
    was_running
}

fn start_turn(state: &AgentState, app: &AppHandle, session_id: &str, root_path: &str, text: &str) -> Result<(), String> {
    let mut sessions = lock(&state.sessions);
    let s = ensure_loaded(&mut sessions, session_id);
    if s.running {
        return Err("The agent is still working. Stop it or wait.".into());
    }
    repair_history(&mut s.data.history);
    s.data.root = root_path.to_string();
    if s.data.title.is_empty() {
        s.data.title = session::title_from(text);
        emit(app, AgentEvent::Title { session: session_id.to_string(), title: s.data.title.clone() });
    }
    s.data.turn += 1;
    let turn = s.data.turn;
    let history_len = s.data.history.len();
    s.data.marks.push(TurnMark { turn, history_len });
    s.data.history.push(Message::User { text: text.to_string() });
    s.data.transcript.push(Entry::User { text: text.to_string(), turn });
    s.running = true;
    persist(s);
    Ok(())
}

#[tauri::command]
pub async fn agent_send(
    app: AppHandle,
    state: State<'_, AgentState>,
    session_id: String,
    root_path: String,
    text: String,
    plan: Option<bool>,
) -> Result<u32, String> {
    let run = Run::prepare(app.clone(), &state, session_id.clone(), &root_path, plan.unwrap_or(false))?;
    start_turn(&state, &app, &session_id, &root_path, &text)?;
    let turn = lock(&state.sessions).get(&session_id).map(|s| s.data.turn).unwrap_or(0);
    let handle = tokio::spawn(run.execute());
    if let Some(s) = lock(&state.sessions).get_mut(&session_id) {
        if s.running {
            s.task = Some(handle.abort_handle());
        }
    }
    Ok(turn)
}

#[tauri::command]
pub async fn agent_compact(
    app: AppHandle,
    state: State<'_, AgentState>,
    session_id: String,
    root_path: String,
) -> Result<(), String> {
    let run = Run::prepare(app.clone(), &state, session_id.clone(), &root_path, false)?;
    {
        let mut sessions = lock(&state.sessions);
        let s = ensure_loaded(&mut sessions, &session_id);
        if s.running {
            return Err("The agent is still working.".into());
        }
        s.running = true;
    }
    let result = run.compact(&provider::client()).await;
    run.with_session(|s| s.running = false);
    emit(&app, AgentEvent::Done { session: session_id, stop_reason: Some("compacted".into()) });
    result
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
pub async fn agent_load_session(state: State<'_, AgentState>, session_id: String) -> Result<SessionView, String> {
    let window = config::read().active().map(Profile::context_window).unwrap_or(0);
    let mut sessions = lock(&state.sessions);
    Ok(view(ensure_loaded(&mut sessions, &session_id), window))
}

#[tauri::command]
pub async fn agent_rewind(
    app: AppHandle,
    state: State<'_, AgentState>,
    session_id: String,
    turn: u32,
) -> Result<SessionView, String> {
    let window = config::read().active().map(Profile::context_window).unwrap_or(0);
    let (restored, result) = {
        let mut sessions = lock(&state.sessions);
        let s = ensure_loaded(&mut sessions, &session_id);
        if s.running {
            return Err("Stop the agent before rewinding.".into());
        }
        let restored = session::rewind(&mut s.data, turn)?;
        persist(s);
        (restored, view(s, window))
    };
    for path in restored {
        emit(&app, AgentEvent::FileChanged { session: session_id.clone(), path });
    }
    emit(&app, AgentEvent::WorkspaceChanged { session: session_id });
    Ok(result)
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

    #[test]
    fn overflow_errors_are_detected() {
        assert!(looks_like_overflow("prompt is too long: 210000 tokens > 200000 maximum"));
        assert!(looks_like_overflow("This model's maximum context length is 128000 tokens"));
        assert!(!looks_like_overflow("invalid api key"));
    }
}
