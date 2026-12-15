pub mod config;
pub mod mcp;
pub mod provider;
pub mod session;
pub mod tools;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

use config::{PermissionMode, Profile};
use provider::{Image, Message, StreamEvent, ToolCall, ToolSpec};
use session::{Entry, Stored, Todo, TurnMark};
use tools::{Category, Scope};

const INSTRUCTION_FILES: &[&str] = &["AGENTS.md", "CLAUDE.md"];
const MAX_INSTRUCTIONS: usize = 40_000;
const MAX_MENTION_BYTES: u64 = 200_000;
const AUTO_COMPACT_PERCENT: u64 = 85;
const SUBAGENT_STEPS: u32 = 30;
const TRANSIENT_RETRIES: u32 = 3;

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
    partial_text: String,
    partial_thinking: String,
}

struct Decision {
    allow: bool,
    always: bool,
    remember: Option<String>,
    feedback: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum AgentEvent {
    Text { session: String, delta: String },
    Thinking { session: String, delta: String },
    Status { session: String, message: String },
    ToolStart { session: String, id: String, name: String, input: Value },
    ToolOutput { session: String, id: String, chunk: String },
    Approval { session: String, id: String, name: String, input: Value, suggestion: Option<String> },
    ToolEnd { session: String, id: String, output: String, is_error: bool },
    FileChanged { session: String, path: String },
    WorkspaceChanged { session: String },
    Todos { session: String, todos: Vec<Todo> },
    Context { session: String, used: u64, window: u64, output_tokens: u64, cost: f64 },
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
    cost: f64,
    running: bool,
}

#[derive(Deserialize, Default)]
pub struct EditorContext {
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    line: Option<u32>,
    #[serde(default)]
    selection: Option<String>,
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
        cost: s.data.cost,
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

fn environment(root: &Path) -> String {
    format!(
        "Environment:\n- OS: {}\n- Shell for run_command: {}\n- Project root: {}\n",
        std::env::consts::OS,
        tools::shell_name(),
        root.display()
    )
}

fn system_prompt(root: &Path, config: &config::AgentConfig, plan: bool) -> String {
    let mut prompt = format!(
        "You are Pyre Agent, an autonomous coding agent inside Pyre IDE, working in the user's project.\n\n{}\n\
         Guidelines:\n\
         - Explore with list_dir, find_files, search and read_file before changing anything. Read a file before editing it.\n\
         - Make the smallest change that fully solves the task and follow the project's existing style.\n\
         - Paths are relative to the project root; nothing outside it is reachable.\n\
         - Prefer edit_file for existing files; use write_file for new files or full rewrites.\n\
         - For work with three or more steps, keep a checklist with update_plan and update it as you go.\n\
         - Use task to delegate broad codebase research to a sub-agent and keep your own context small.\n\
         - Start servers and watchers with run_command(background=true) and stop them when done.\n\
         - After changing code, run the project's tests or checks with run_command when they exist.\n\
         - If the user rejects an action, do not retry it; adjust the plan or ask.\n\
         - Keep replies short, use Markdown, and cite code as path:line.\n",
        environment(root)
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

pub fn command_allowed(allowed: &[String], command: &str) -> bool {
    let command = command.trim();
    if ["&&", "||", ";", "|", "`", "$(", ">", "<", "\n"].iter().any(|op| command.contains(op)) {
        return false;
    }
    allowed
        .iter()
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .any(|p| command == p || command.starts_with(&format!("{p} ")))
}

fn command_suggestion(command: &str) -> Option<String> {
    let words: Vec<&str> = command.split_whitespace().collect();
    let first = *words.first()?;
    let takes_subcommand = ["git", "npm", "pnpm", "yarn", "cargo", "go", "python", "python3", "pip", "uv", "dotnet", "docker", "make"];
    let prefix = if takes_subcommand.contains(&first) && words.len() > 1 && !words[1].starts_with('-') {
        format!("{first} {}", words[1])
    } else {
        first.to_string()
    };
    Some(prefix)
}

fn expand_mentions(root: &Path, text: &str) -> String {
    let mut seen = HashSet::new();
    let mut blocks = Vec::new();
    for token in text.split_whitespace().filter(|t| t.starts_with('@') && t.len() > 1) {
        let raw = token[1..].trim_end_matches([',', '.', ';', ':', ')', '!', '?']);
        if blocks.len() >= 10 || !seen.insert(raw.to_string()) {
            continue;
        }
        let Ok(path) = tools::resolve(root, raw) else { continue };
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.is_file() && meta.len() <= MAX_MENTION_BYTES {
            if let Ok(content) = std::fs::read_to_string(&path) {
                blocks.push(format!("<file path=\"{raw}\">\n{content}\n</file>"));
            }
        } else if meta.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&path) {
                let mut names: Vec<String> = entries
                    .filter_map(|e| e.ok())
                    .map(|e| {
                        let name = e.file_name().to_string_lossy().to_string();
                        if e.path().is_dir() { format!("{name}/") } else { name }
                    })
                    .collect();
                names.sort();
                names.truncate(300);
                blocks.push(format!("<directory path=\"{raw}\">\n{}\n</directory>", names.join("\n")));
            }
        }
    }
    if blocks.is_empty() {
        text.to_string()
    } else {
        format!("{text}\n\n{}", blocks.join("\n\n"))
    }
}

fn editor_block(root: &Path, context: &EditorContext) -> Option<String> {
    let path = context.path.as_deref()?;
    let rel = Path::new(path)
        .strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| path.to_string());
    let mut block = format!("<editor>\nThe user is viewing {rel}");
    if let Some(line) = context.line {
        block.push_str(&format!(" (cursor on line {line})"));
    }
    block.push('.');
    if let Some(selection) = context.selection.as_deref().filter(|s| !s.trim().is_empty()) {
        let selection: String = selection.chars().take(20_000).collect();
        block.push_str(&format!("\nSelected text:\n```\n{selection}\n```"));
    }
    block.push_str("\n</editor>");
    Some(block)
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

fn flush_partial(s: &mut Session) {
    let thinking = std::mem::take(&mut s.partial_thinking);
    let text = std::mem::take(&mut s.partial_text);
    if !thinking.trim().is_empty() {
        s.data.transcript.push(Entry::Thinking { text: thinking });
    }
    if !text.trim().is_empty() {
        s.data.transcript.push(Entry::Assistant { text: format!("{text}\n\n*(stopped)*") });
        repair_history(&mut s.data.history);
        s.data.history.push(Message::Assistant { text, tool_calls: Vec::new(), thinking: Vec::new() });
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

    fn add_cost(&self, input: u64, output: u64) -> (f64, u64) {
        let (price_in, price_out) = self.profile.prices();
        let cost = input as f64 * price_in / 1e6 + output as f64 * price_out / 1e6;
        self.with_session(|s| {
            s.data.cost += cost;
            s.data.output_tokens += output;
            (s.data.cost, s.data.output_tokens)
        })
    }

    fn streaming_sink(&self) -> impl FnMut(StreamEvent) + Send + 'static {
        let app = self.app.clone();
        let session = self.sid();
        let sessions = self.sessions.clone();
        move |event: StreamEvent| {
            let event = match event {
                StreamEvent::Text(delta) => {
                    if let Some(s) = lock(&sessions).get_mut(&session) {
                        s.partial_text.push_str(&delta);
                    }
                    AgentEvent::Text { session: session.clone(), delta }
                }
                StreamEvent::Thinking(delta) => {
                    if let Some(s) = lock(&sessions).get_mut(&session) {
                        s.partial_thinking.push_str(&delta);
                    }
                    AgentEvent::Thinking { session: session.clone(), delta }
                }
                StreamEvent::Status(message) => AgentEvent::Status { session: session.clone(), message },
            };
            emit(&app, event);
        }
    }

    async fn mcp_tools(&self, config: &config::AgentConfig) -> Vec<ToolSpec> {
        if self.plan || config.permissions.mcp == PermissionMode::Off || config.mcp_servers.is_empty() {
            return Vec::new();
        }
        mcp::sync(&config.mcp_servers).await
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
                Message::User { text, images } if !images.is_empty() => {
                    Message::user(format!("{text}\n[{} image(s) omitted]", images.len()))
                }
                other => other,
            })
            .collect();
        request.push(Message::user(COMPACT_PROMPT));

        let config = config::read();
        let specs = tools::specs(&config.permissions, if self.plan { Scope::Plan } else { Scope::Main }, &[]);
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
        let (cost, _) = self.add_cost(turn.input_tokens, turn.output_tokens);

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
            cost,
        });
        Ok(())
    }

    async fn execute(self) {
        let http = provider::client();
        let window = self.profile.context_window();
        let max_steps = config::read().max_steps.max(1);
        let mut stop_reason = None;
        let mut retried_overflow = false;
        let mut transient_retries = 0;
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
            let extra = self.mcp_tools(&config).await;
            let specs = tools::specs(&config.permissions, if self.plan { Scope::Plan } else { Scope::Main }, &extra);
            let history = self.with_session(|s| {
                s.partial_text.clear();
                s.partial_thinking.clear();
                s.data.history.clone()
            });

            let mut sink = self.streaming_sink();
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
                Err(message) if provider::is_transient(&message) && transient_retries < TRANSIENT_RETRIES => {
                    transient_retries += 1;
                    step -= 1;
                    let wait = 5 * transient_retries as u64;
                    self.with_session(|s| {
                        s.partial_text.clear();
                        s.partial_thinking.clear();
                    });
                    self.emit(AgentEvent::Status {
                        session: self.sid(),
                        message: format!("{message}. Retrying in {wait}s"),
                    });
                    tokio::time::sleep(Duration::from_secs(wait)).await;
                    continue;
                }
                Err(message) => {
                    self.with_session(flush_partial);
                    self.fail(message);
                    stop_reason = Some("error".into());
                    break;
                }
            };
            transient_retries = 0;

            let used = if turn.input_tokens > 0 {
                turn.input_tokens + turn.output_tokens
            } else {
                estimate_tokens(&system, &history) + (turn.text.len() / 4) as u64
            };
            let (cost, _) = self.add_cost(turn.input_tokens, turn.output_tokens);
            self.emit(AgentEvent::Context {
                session: self.sid(),
                used,
                window,
                output_tokens: turn.output_tokens,
                cost,
            });
            stop_reason = turn.stop_reason.clone();
            let calls = turn.tool_calls.clone();
            self.with_session(|s| {
                s.partial_text.clear();
                s.partial_thinking.clear();
                s.data.context_tokens = used;
                if !turn.thinking.trim().is_empty() {
                    s.data.transcript.push(Entry::Thinking { text: turn.thinking.clone() });
                }
                if !turn.text.trim().is_empty() {
                    s.data.transcript.push(Entry::Assistant { text: turn.text.clone() });
                }
                s.data.history.push(Message::Assistant {
                    text: turn.text,
                    tool_calls: turn.tool_calls,
                    thinking: turn.thinking_blocks,
                });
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

    async fn subagent(&self, call: &ToolCall, config: &config::AgentConfig) -> Result<String, String> {
        let prompt = call.input["prompt"].as_str().ok_or("Missing 'prompt'")?.to_string();
        let http = provider::client();
        let specs: Vec<ToolSpec> = tools::specs(&config.permissions, Scope::SubAgent, &[])
            .into_iter()
            .filter(|t| tools::mode_for(&config.permissions, tools::category(&t.name)) == PermissionMode::Auto)
            .collect();
        let system = format!(
            "You are a read-only research sub-agent working for a coding agent in Pyre IDE.\n\n{}\n\
             Investigate with the tools you have, then reply with a complete, specific report: findings, \
             relevant file paths with line numbers, and code excerpts where useful. You cannot edit files or run commands.",
            environment(&self.root)
        );
        let mut history = vec![Message::user(prompt)];
        let report = |line: String| {
            self.emit(AgentEvent::ToolOutput { session: self.sid(), id: call.id.clone(), chunk: format!("{line}\n") });
        };
        let quiet = |_: &str| {};

        for _ in 0..SUBAGENT_STEPS {
            let mut sink = |event: StreamEvent| {
                if let StreamEvent::Status(message) = event {
                    report(message);
                }
            };
            let turn =
                provider::stream_turn(&http, &self.profile, self.key.as_deref(), &system, &history, &specs, &mut sink)
                    .await?;
            self.add_cost(turn.input_tokens, turn.output_tokens);
            let calls = turn.tool_calls.clone();
            history.push(Message::Assistant {
                text: turn.text.clone(),
                tool_calls: turn.tool_calls,
                thinking: turn.thinking_blocks,
            });
            if calls.is_empty() {
                return Ok(if turn.text.trim().is_empty() { "(no report)".into() } else { turn.text });
            }
            for sub in &calls {
                let target = ["path", "pattern", "query", "url"]
                    .iter()
                    .find_map(|k| sub.input[*k].as_str())
                    .unwrap_or("");
                report(format!("{} {target}", sub.name));
                let (content, is_error) = match tools::execute(&self.root, sub, &quiet).await {
                    Ok(out) => (out, false),
                    Err(e) => (e, true),
                };
                history.push(Message::ToolResult { id: sub.id.clone(), content, is_error });
            }
        }
        Err(format!("Sub-agent stopped after {SUBAGENT_STEPS} steps without a final report"))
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
        if call.name == "task" {
            return match self.subagent(call, config).await {
                Ok(report) => (report, false),
                Err(e) => (e, true),
            };
        }

        let category = tools::category(&call.name);
        if self.plan && !matches!(category, Category::Read | Category::Web) {
            return ("Plan mode is active: only reading tools are available. Present the plan instead.".into(), true);
        }
        let mut mode = tools::mode_for(&config.permissions, category);
        let command = call.input["command"].as_str().unwrap_or("");
        if mode == PermissionMode::Ask
            && (self.with_session(|s| s.allowed.contains(&category))
                || (category == Category::Terminal && command_allowed(&config.permissions.allowed_commands, command)))
        {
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
                    suggestion: if category == Category::Terminal { command_suggestion(command) } else { None },
                });
                let decision = rx
                    .await
                    .unwrap_or(Decision { allow: false, always: false, remember: None, feedback: None });
                self.with_session(|s| update_tool_entry(&mut s.data, &call.id, "running", None));
                if decision.allow && decision.always {
                    self.with_session(|s| s.allowed.insert(category));
                }
                if let Some(prefix) = decision.remember.filter(|p| decision.allow && !p.trim().is_empty()) {
                    let mut stored = config::read();
                    if !stored.permissions.allowed_commands.contains(&prefix) {
                        stored.permissions.allowed_commands.push(prefix);
                        let _ = config::save(&stored);
                    }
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

        if category == Category::Mcp {
            return match mcp::call(&call.name, call.input.clone()).await {
                Ok(out) => (out, false),
                Err(e) => (e, true),
            };
        }

        let targets = tools::edit_targets(&self.root, call);
        if !targets.is_empty() {
            self.with_session(|s| {
                for path in &targets {
                    session::record_checkpoint(&mut s.data, path);
                }
            });
        }

        let app = self.app.clone();
        let session = self.sid();
        let id = call.id.clone();
        let on_output = move |chunk: &str| {
            emit(&app, AgentEvent::ToolOutput { session: session.clone(), id: id.clone(), chunk: chunk.to_string() });
        };
        let result = tools::execute(&self.root, call, &on_output).await;
        if category == Category::Terminal {
            self.emit(AgentEvent::WorkspaceChanged { session: self.sid() });
        }
        match result {
            Ok(output) => {
                for path in targets {
                    self.emit(AgentEvent::FileChanged { session: self.sid(), path: path.to_string_lossy().to_string() });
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
    flush_partial(s);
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

#[tauri::command]
pub async fn agent_send(
    app: AppHandle,
    state: State<'_, AgentState>,
    session_id: String,
    root_path: String,
    text: String,
    plan: Option<bool>,
    images: Option<Vec<Image>>,
    context: Option<EditorContext>,
) -> Result<u32, String> {
    let run = Run::prepare(app.clone(), &state, session_id.clone(), &root_path, plan.unwrap_or(false))?;
    let images = images.unwrap_or_default();
    let mut model_text = expand_mentions(&run.root, &text);
    if let Some(block) = context.as_ref().and_then(|c| editor_block(&run.root, c)) {
        model_text = format!("{model_text}\n\n{block}");
    }

    let turn = {
        let mut sessions = lock(&state.sessions);
        let s = ensure_loaded(&mut sessions, &session_id);
        if s.running {
            return Err("The agent is still working. Stop it or wait.".into());
        }
        repair_history(&mut s.data.history);
        s.data.root = root_path.clone();
        if s.data.title.is_empty() {
            s.data.title = session::title_from(&text);
            emit(&app, AgentEvent::Title { session: session_id.clone(), title: s.data.title.clone() });
        }
        s.data.turn += 1;
        let turn = s.data.turn;
        let history_len = s.data.history.len();
        s.data.marks.push(TurnMark { turn, history_len });
        s.data.transcript.push(Entry::User {
            text: text.clone(),
            turn,
            images: images.iter().map(|i| format!("data:{};base64,{}", i.media_type, i.data)).collect(),
        });
        s.data.history.push(Message::User { text: model_text, images });
        s.running = true;
        persist(s);
        turn
    };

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
pub async fn agent_changes(state: State<'_, AgentState>, session_id: String) -> Result<Vec<session::FileChange>, String> {
    let mut sessions = lock(&state.sessions);
    Ok(session::changes(&ensure_loaded(&mut sessions, &session_id).data))
}

#[tauri::command]
pub async fn agent_revert_file(
    app: AppHandle,
    state: State<'_, AgentState>,
    session_id: String,
    path: String,
) -> Result<Vec<session::FileChange>, String> {
    let changes = {
        let mut sessions = lock(&state.sessions);
        let s = ensure_loaded(&mut sessions, &session_id);
        session::revert_file(&mut s.data, &path)?;
        persist(s);
        session::changes(&s.data)
    };
    emit(&app, AgentEvent::FileChanged { session: session_id.clone(), path });
    emit(&app, AgentEvent::WorkspaceChanged { session: session_id });
    Ok(changes)
}

#[tauri::command]
pub async fn agent_respond(
    state: State<'_, AgentState>,
    approval_id: String,
    allow: bool,
    always: bool,
    remember: Option<String>,
    feedback: Option<String>,
) -> Result<(), String> {
    let sender = lock(&state.approvals)
        .remove(&approval_id)
        .ok_or("This approval is no longer pending.")?;
    let _ = sender.send(Decision { allow, always, remember, feedback });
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
            Message::user("go"),
            Message::Assistant {
                text: String::new(),
                tool_calls: vec![
                    ToolCall { id: "a".into(), name: "list_dir".into(), input: json!({}) },
                    ToolCall { id: "b".into(), name: "list_dir".into(), input: json!({}) },
                ],
                thinking: Vec::new(),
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

    #[test]
    fn allow_list_matches_prefixes_but_not_chains() {
        let allowed = vec!["npm test".to_string(), "git status".to_string()];
        assert!(command_allowed(&allowed, "npm test"));
        assert!(command_allowed(&allowed, "npm test -- --watch=false"));
        assert!(!command_allowed(&allowed, "npm testing"));
        assert!(!command_allowed(&allowed, "npm test && rm -rf ."));
        assert!(!command_allowed(&allowed, "git status | sh"));
        assert_eq!(command_suggestion("git commit -m x").as_deref(), Some("git commit"));
        assert_eq!(command_suggestion("ls -la").as_deref(), Some("ls"));
    }

    #[test]
    fn mentions_inline_project_files() {
        let root = std::env::temp_dir().join(format!("pyre_mentions_{}", session::now_secs()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("a.txt"), "hello").unwrap();
        let text = expand_mentions(&root, "look at @a.txt, and @missing.txt");
        assert!(text.contains("<file path=\"a.txt\">\nhello"));
        assert!(!text.contains("missing.txt\">"));
        let _ = std::fs::remove_dir_all(root);
    }
}
