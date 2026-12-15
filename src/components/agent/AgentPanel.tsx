import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AtomSelect } from "../AtomSelect";
import { Octicon } from "../Octicon";
import { Markdown } from "./Markdown";
import { AgentSettings } from "./AgentSettings";
import {
  AgentConfig,
  AgentEvent,
  ChatItem,
  contextWindowOf,
  INIT_PROMPT,
  InstructionFiles,
  MODE_PRESETS,
  presetOf,
  SessionSummary,
  SessionView,
  SLASH_COMMANDS,
  Todo,
} from "./types";
import type { AtomNotificationKind } from "../../types/atom";

interface AgentPanelProps {
  rootPath: string;
  width: number;
  onClose: () => void;
  onOpenFile: (path: string, line?: number) => void;
  onFileChanged: (path: string) => void;
  onWorkspaceChanged: () => void;
  onNotify: (msg: string, kind?: AtomNotificationKind) => void;
}

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type View = "chat" | "settings" | "history";

const AGENTS_TEMPLATE = `# AGENTS.md

Instructions for the Pyre agent working in this project.

## Project
- What this project does:
- How to run it:
- How to test it:

## Conventions
-
`;

const EXECUTE_PLAN = "The plan is approved. Implement it now and keep the checklist updated as you go.";

const newSessionId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const storageKey = (root: string) => `pyre-agent-session:${root}`;

const formatTokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

const timeAgo = (secs: number) => {
  const diff = Math.max(0, Date.now() / 1000 - secs);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

function appendStream(prev: ChatItem[], kind: "assistant" | "thinking", delta: string): ChatItem[] {
  const last = prev[prev.length - 1];
  if (last && last.kind === kind) {
    return [...prev.slice(0, -1), { kind, text: last.text + delta }];
  }
  return [...prev, { kind, text: delta }];
}

function updateLastTool(prev: ChatItem[], id: string, update: (item: ToolItem) => ToolItem): ChatItem[] {
  for (let i = prev.length - 1; i >= 0; i--) {
    const item = prev[i];
    if (item.kind === "tool" && item.id === id) {
      const next = prev.slice();
      next[i] = update(item);
      return next;
    }
  }
  return prev;
}

function toolTitle(item: ToolItem): { verb: string; target: string; icon: React.ComponentProps<typeof Octicon>["name"] } {
  const input = item.input;
  switch (item.name) {
    case "read_file":
      return { verb: "Read", target: str(input.path), icon: "file" };
    case "list_dir":
      return { verb: "List", target: str(input.path) || ".", icon: "file-directory" };
    case "find_files":
      return { verb: "Find", target: str(input.pattern), icon: "search" };
    case "search":
      return { verb: "Search", target: str(input.query), icon: "search" };
    case "edit_file":
      return { verb: "Edit", target: str(input.path), icon: "pencil" };
    case "write_file":
      return { verb: "Write", target: str(input.path), icon: "file-add" };
    case "run_command":
      return { verb: "Run", target: str(input.command), icon: "terminal" };
    case "update_plan":
      return { verb: "Update plan", target: "", icon: "checklist" };
    default:
      return { verb: item.name, target: "", icon: "tools" };
  }
}

const DiffView: React.FC<{ oldText: string; newText: string }> = ({ oldText, newText }) => (
  <pre className="pyre-agent-diff">
    {oldText.split("\n").map((l, i) => (
      <div key={`o${i}`} className="del">
        - {l}
      </div>
    ))}
    {newText.split("\n").map((l, i) => (
      <div key={`n${i}`} className="add">
        + {l}
      </div>
    ))}
  </pre>
);

const ToolDetails: React.FC<{ item: ToolItem }> = ({ item }) => {
  const input = item.input;
  if (item.name === "edit_file") {
    return <DiffView oldText={str(input.old_string)} newText={str(input.new_string)} />;
  }
  if (item.name === "write_file") {
    const lines = str(input.content).split("\n");
    return (
      <pre className="pyre-agent-diff">
        {lines.slice(0, 60).map((l, i) => (
          <div key={i} className="add">
            + {l}
          </div>
        ))}
        {lines.length > 60 && <div className="more">... {lines.length - 60} more lines</div>}
      </pre>
    );
  }
  if (item.name === "run_command") {
    return <pre className="pyre-agent-cmd">{`$ ${str(input.command)}`}</pre>;
  }
  return null;
};

interface ToolCardProps {
  item: ToolItem;
  onOpenPath: (relative: string) => void;
  onRespond: (item: ToolItem, allow: boolean, always: boolean, feedback?: string) => void;
}

const ToolCard: React.FC<ToolCardProps> = ({ item, onOpenPath, onRespond }) => {
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState("");
  const { verb, target, icon } = toolTitle(item);
  const awaiting = item.status === "approval" && Boolean(item.approvalId);
  const isPath = ["read_file", "edit_file", "write_file"].includes(item.name);
  const category = item.name === "run_command" ? "commands" : "edits";

  return (
    <div className={`pyre-agent-tool ${item.status}`}>
      <button type="button" className="pyre-agent-tool-head" onClick={() => setExpanded((v) => !v)}>
        <span className="pyre-agent-tool-status" aria-label={item.status} />
        <Octicon name={icon} size={12} />
        <span className="pyre-agent-tool-verb">{verb}</span>
        {target && (
          <span
            className={`pyre-agent-tool-target ${isPath ? "link" : ""}`}
            title={target}
            onClick={(e) => {
              if (!isPath) return;
              e.stopPropagation();
              onOpenPath(target);
            }}
          >
            {target}
          </span>
        )}
        <Octicon name={expanded ? "chevron-down" : "chevron-right"} size={10} className="pyre-agent-tool-chevron" />
      </button>

      {(expanded || awaiting) && <ToolDetails item={item} />}
      {expanded && item.output && <pre className="pyre-agent-tool-output">{item.output}</pre>}

      {awaiting && (
        <div className="pyre-agent-approval">
          <div className="pyre-agent-row">
            <button type="button" className="atom-btn sm primary" onClick={() => onRespond(item, true, false)}>
              Allow
            </button>
            <button type="button" className="atom-btn sm" onClick={() => onRespond(item, true, true)}>
              Allow {category} for this chat
            </button>
            <div className="pyre-agent-grow" />
            <button
              type="button"
              className="atom-btn sm danger"
              onClick={() => onRespond(item, false, false, feedback)}
            >
              Reject
            </button>
          </div>
          <input
            className="atom-input"
            value={feedback}
            placeholder="Optional: tell the agent what to do instead, then Reject"
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && feedback.trim()) onRespond(item, false, false, feedback);
            }}
          />
        </div>
      )}
    </div>
  );
};

const Collapsible: React.FC<{ label: string; className: string; children: React.ReactNode }> = ({
  label,
  className,
  children,
}) => {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <button type="button" onClick={() => setOpen((v) => !v)}>
        <Octicon name={open ? "chevron-down" : "chevron-right"} size={10} />
        {label}
      </button>
      {open && <div className={`${className}-body`}>{children}</div>}
    </div>
  );
};

const ContextMeter: React.FC<{ used: number; window: number; onCompact: () => void }> = ({ used, window, onCompact }) => {
  const ratio = window > 0 ? Math.min(1, used / window) : 0;
  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  const level = ratio >= 0.85 ? "high" : ratio >= 0.6 ? "mid" : "low";
  return (
    <button
      type="button"
      className={`pyre-agent-context ${level}`}
      title={`Context: ${formatTokens(used)} / ${formatTokens(window)} tokens. Auto-compacts at 85%. Click to compact now.`}
      onClick={onCompact}
    >
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r={radius} className="track" />
        <circle
          cx="9"
          cy="9"
          r={radius}
          className="fill"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          transform="rotate(-90 9 9)"
        />
      </svg>
      <span>{Math.round(ratio * 100)}%</span>
    </button>
  );
};

const TodoList: React.FC<{ todos: Todo[] }> = ({ todos }) => {
  const [open, setOpen] = useState(true);
  const done = todos.filter((t) => t.status === "completed").length;
  const current = todos.find((t) => t.status === "in_progress");
  return (
    <div className="pyre-agent-todos">
      <button type="button" className="pyre-agent-todos-head" onClick={() => setOpen((v) => !v)}>
        <Octicon name="checklist" size={12} />
        <span className="pyre-agent-grow">{current && !open ? current.content : "Plan"}</span>
        <span className="pyre-agent-todos-count">
          {done}/{todos.length}
        </span>
        <Octicon name={open ? "chevron-down" : "chevron-up"} size={10} />
      </button>
      {open && (
        <ul>
          {todos.map((t, i) => (
            <li key={i} className={t.status}>
              <span className="mark" />
              {t.content}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const AgentPanel: React.FC<AgentPanelProps> = (props) => {
  const { rootPath, width, onClose, onOpenFile, onNotify } = props;
  const [config, setConfig] = useState<AgentConfig | null>(null);
  const [instructions, setInstructions] = useState<InstructionFiles | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [running, setRunning] = useState(false);
  const [input, setInput] = useState("");
  const [view, setView] = useState<View>("chat");
  const [title, setTitle] = useState("");
  const [todos, setTodos] = useState<Todo[]>([]);
  const [context, setContext] = useState({ used: 0, window: 0 });
  const [compacting, setCompacting] = useState(false);
  const [planMode, setPlanMode] = useState(false);
  const [planReady, setPlanReady] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [slashIndex, setSlashIndex] = useState(0);

  const sessionRef = useRef(newSessionId());
  const queuedRef = useRef<string | null>(null);
  const lastPlanRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const propsRef = useRef(props);
  propsRef.current = props;

  const active = config?.profiles.find((p) => p.id === config.active_profile) ?? null;
  const windowSize = context.window || contextWindowOf(active);

  const sep = rootPath.includes("\\") ? "\\" : "/";
  const absolute = useCallback(
    (relative: string) =>
      /^([a-zA-Z]:[\\/]|\/)/.test(relative)
        ? relative
        : `${rootPath.replace(/[\\/]+$/, "")}${sep}${relative.replace(/^\.?[\\/]/, "").replace(/[\\/]/g, sep)}`,
    [rootPath, sep]
  );

  const refreshInstructions = useCallback(() => {
    if (!rootPath) return;
    invoke<InstructionFiles>("agent_instruction_files", { rootPath })
      .then(setInstructions)
      .catch(() => setInstructions(null));
  }, [rootPath]);

  useEffect(() => {
    invoke<AgentConfig>("agent_load_config")
      .then(setConfig)
      .catch((err) => onNotify(`Agent config: ${String(err)}`, "error"));
  }, [onNotify]);

  useEffect(refreshInstructions, [refreshInstructions]);

  const applySession = useCallback((v: SessionView) => {
    sessionRef.current = v.id;
    setItems(v.transcript);
    setTodos(v.todos);
    setTitle(v.title);
    setContext({ used: v.context_tokens, window: v.context_window });
    setRunning(v.running);
    setCompacting(false);
    setPlanReady(false);
    stickRef.current = true;
  }, []);

  const openSession = useCallback(
    async (id: string) => {
      try {
        applySession(await invoke<SessionView>("agent_load_session", { sessionId: id }));
        if (rootPath) localStorage.setItem(storageKey(rootPath), id);
        setView("chat");
      } catch (err) {
        onNotify(`Could not open chat: ${String(err)}`, "error");
      }
    },
    [applySession, rootPath, onNotify]
  );

  const newChat = useCallback(() => {
    const id = newSessionId();
    sessionRef.current = id;
    if (rootPath) localStorage.setItem(storageKey(rootPath), id);
    setItems([]);
    setTodos([]);
    setTitle("");
    setContext({ used: 0, window: 0 });
    setRunning(false);
    setCompacting(false);
    setPlanReady(false);
    queuedRef.current = null;
    setQueued(null);
    setView("chat");
  }, [rootPath]);

  useEffect(() => {
    if (!rootPath) return;
    const saved = localStorage.getItem(storageKey(rootPath));
    if (saved) void openSession(saved);
    else newChat();
  }, [rootPath]);

  const dispatch = useCallback(
    async (text: string, plan: boolean) => {
      if (!rootPath) {
        onNotify("Open a project folder first", "warning");
        return;
      }
      stickRef.current = true;
      lastPlanRef.current = plan;
      setPlanReady(false);
      setItems((prev) => [...prev, { kind: "user", text }]);
      setRunning(true);
      try {
        const turn = await invoke<number>("agent_send", { sessionId: sessionRef.current, rootPath, text, plan });
        localStorage.setItem(storageKey(rootPath), sessionRef.current);
        setItems((prev) => {
          for (let i = prev.length - 1; i >= 0; i--) {
            const it = prev[i];
            if (it.kind === "user" && it.turn === undefined) {
              const next = prev.slice();
              next[i] = { ...it, turn };
              return next;
            }
          }
          return prev;
        });
      } catch (err) {
        setRunning(false);
        setItems((prev) => [...prev, { kind: "error", text: String(err) }]);
      }
    },
    [rootPath, onNotify]
  );

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  useEffect(() => {
    const unlisten = listen<AgentEvent>("agent-event", ({ payload: ev }) => {
      if (ev.session !== sessionRef.current) return;
      switch (ev.type) {
        case "text":
          setItems((prev) => appendStream(prev, "assistant", ev.delta));
          break;
        case "thinking":
          setItems((prev) => appendStream(prev, "thinking", ev.delta));
          break;
        case "tool_start":
          setItems((prev) => [...prev, { kind: "tool", id: ev.id, name: ev.name, input: ev.input ?? {}, status: "running" }]);
          break;
        case "approval": {
          const toolId = ev.id.slice(ev.session.length + 1);
          setItems((prev) => updateLastTool(prev, toolId, (t) => ({ ...t, status: "approval", approvalId: ev.id })));
          break;
        }
        case "tool_end":
          setItems((prev) =>
            updateLastTool(prev, ev.id, (t) => ({
              ...t,
              status: ev.is_error ? "error" : "done",
              output: ev.output,
              approvalId: undefined,
            }))
          );
          break;
        case "file_changed":
          propsRef.current.onFileChanged(ev.path);
          break;
        case "workspace_changed":
          propsRef.current.onWorkspaceChanged();
          break;
        case "todos":
          setTodos(ev.todos);
          break;
        case "context":
          setContext({ used: ev.used, window: ev.window });
          break;
        case "compacting":
          setCompacting(true);
          break;
        case "compacted":
          setCompacting(false);
          setItems((prev) => [...prev, { kind: "compacted", summary: ev.summary }]);
          break;
        case "title":
          setTitle(ev.title);
          break;
        case "error":
          setItems((prev) => [...prev, { kind: "error", text: ev.message }]);
          break;
        case "done": {
          setRunning(false);
          setCompacting(false);
          setItems((prev) =>
            prev.map((it) =>
              it.kind === "tool" && (it.status === "running" || it.status === "approval")
                ? { ...it, status: "error", output: "Cancelled", approvalId: undefined }
                : it
            )
          );
          const finished = !["cancelled", "error", "compacted", "max_steps"].includes(ev.stop_reason ?? "");
          if (lastPlanRef.current && finished) setPlanReady(true);
          const next = queuedRef.current;
          if (next && ev.stop_reason !== "cancelled") {
            queuedRef.current = null;
            setQueued(null);
            window.setTimeout(() => void dispatchRef.current(next, false), 0);
          }
          break;
        }
      }
    });
    return () => {
      void unlisten.then((off) => off());
    };
  }, []);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [items, compacting]);

  const saveConfig = useCallback(
    async (next: AgentConfig) => {
      try {
        setConfig(await invoke<AgentConfig>("agent_save_config", { config: next }));
      } catch (err) {
        onNotify(`Could not save agent settings: ${String(err)}`, "error");
      }
    },
    [onNotify]
  );

  const setKey = useCallback(
    async (profileId: string, key: string | null) => {
      try {
        setConfig(await invoke<AgentConfig>("agent_set_key", { profileId, key }));
      } catch (err) {
        onNotify(`Could not store key: ${String(err)}`, "error");
      }
    },
    [onNotify]
  );

  const openInstructions = useCallback(
    async (path: string, exists: boolean) => {
      try {
        if (!exists) await invoke("write_file_content", { filePath: path, content: AGENTS_TEMPLATE });
        onOpenFile(path);
        refreshInstructions();
      } catch (err) {
        onNotify(`Could not open ${path}: ${String(err)}`, "error");
      }
    },
    [onOpenFile, onNotify, refreshInstructions]
  );

  const openHistory = useCallback(async () => {
    setView("history");
    try {
      setSessions(await invoke<SessionSummary[]>("agent_list_sessions", { rootPath }));
    } catch (err) {
      onNotify(`Could not list chats: ${String(err)}`, "error");
    }
  }, [rootPath, onNotify]);

  const deleteSession = async (id: string) => {
    await invoke("agent_delete_session", { sessionId: id }).catch(() => undefined);
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (id === sessionRef.current) newChat();
  };

  const compactNow = () => {
    if (running) {
      onNotify("Wait for the agent to finish before compacting", "warning");
      return;
    }
    if (items.length === 0) return;
    setRunning(true);
    setCompacting(true);
    invoke("agent_compact", { sessionId: sessionRef.current, rootPath }).catch((err) => {
      setRunning(false);
      setCompacting(false);
      setItems((prev) => [...prev, { kind: "error", text: `Compaction failed: ${String(err)}` }]);
    });
  };

  const stop = () => {
    queuedRef.current = null;
    setQueued(null);
    void invoke("agent_cancel", { sessionId: sessionRef.current }).catch(() => undefined);
  };

  const respond = (item: ToolItem, allow: boolean, always: boolean, feedback?: string) => {
    if (!item.approvalId) return;
    const approvalId = item.approvalId;
    setItems((prev) => updateLastTool(prev, item.id, (t) => ({ ...t, status: "running", approvalId: undefined })));
    invoke("agent_respond", { approvalId, allow, always, feedback: feedback?.trim() || null }).catch((err) =>
      onNotify(String(err), "warning")
    );
  };

  const rewind = async (turn: number, text: string) => {
    if (running) {
      onNotify("Stop the agent before rewinding", "warning");
      return;
    }
    if (!window.confirm("Rewind to before this message? Files the agent edited after it are restored and later messages are removed.")) {
      return;
    }
    try {
      applySession(await invoke<SessionView>("agent_rewind", { sessionId: sessionRef.current, turn }));
      setInput(text);
      onNotify("Rewound the chat and restored files", "success");
    } catch (err) {
      onNotify(`Rewind failed: ${String(err)}`, "error");
    }
  };

  const slashMatches =
    input.startsWith("/") && !/\s/.test(input) ? SLASH_COMMANDS.filter((c) => c.name.startsWith(input)) : [];

  const runSlash = (raw: string): boolean => {
    const [cmd] = raw.split(/\s+/);
    const arg = raw.slice(cmd.length).trim();
    switch (cmd) {
      case "/new":
      case "/clear":
        if (running) stop();
        newChat();
        return true;
      case "/history":
        void openHistory();
        return true;
      case "/compact":
        compactNow();
        return true;
      case "/init":
        if (running) {
          onNotify("Wait for the agent to finish first", "warning");
          return false;
        }
        void dispatch(INIT_PROMPT, false);
        return true;
      case "/plan":
        if (!arg) {
          setPlanMode(true);
          return true;
        }
        if (running) {
          onNotify("Wait for the agent to finish first", "warning");
          return false;
        }
        void dispatch(arg, true);
        return true;
      default:
        onNotify(`Unknown command ${cmd}`, "warning");
        return false;
    }
  };

  const submit = () => {
    const text = input.trim();
    if (!text) return;
    if (text.startsWith("/")) {
      if (runSlash(text)) setInput("");
      return;
    }
    setInput("");
    if (running) {
      queuedRef.current = queuedRef.current ? `${queuedRef.current}\n\n${text}` : text;
      setQueued(queuedRef.current);
      return;
    }
    void dispatch(text, planMode);
  };

  const preset = config ? presetOf(config.permissions) : "ask";
  const modeOptions = [
    ...MODE_PRESETS.map((p) => ({ value: p.value, label: p.label })),
    ...(preset === "custom" ? [{ value: "custom", label: "Custom" }] : []),
  ];
  const modelIds = active ? active.models.map((m) => m.id) : [];
  if (active?.model && !modelIds.includes(active.model)) modelIds.unshift(active.model);
  const modelOptions = modelIds.map((id) => ({ value: id, label: id }));

  const renderChat = () => (
    <>
      <div
        className="pyre-agent-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {items.length === 0 && (
          <div className="pyre-agent-empty">
            <Octicon name="hubot" size={28} />
            <p>Ask the agent to explain, fix or build something in this project.</p>
            <p className="pyre-agent-hint">Type / for commands: /plan, /compact, /init, /history</p>
            {!active?.has_key && active?.provider === "anthropic" && (
              <button type="button" className="atom-btn sm primary" onClick={() => setView("settings")}>
                Add an API key
              </button>
            )}
            {instructions?.project && (
              <p className="pyre-agent-hint">Using {instructions.project.split(/[\\/]/).pop()}</p>
            )}
          </div>
        )}
        {items.map((item, i) => {
          switch (item.kind) {
            case "user":
              return (
                <div key={i} className="pyre-agent-user-wrap">
                  {item.turn !== undefined && (
                    <button
                      type="button"
                      className="pyre-agent-rewind"
                      title="Rewind to before this message"
                      onClick={() => void rewind(item.turn as number, item.text)}
                    >
                      <Octicon name="history" size={12} />
                    </button>
                  )}
                  <div className="pyre-agent-user">{item.text}</div>
                </div>
              );
            case "assistant":
              return (
                <div key={i} className="pyre-agent-assistant">
                  <Markdown text={item.text} />
                </div>
              );
            case "thinking":
              return (
                <Collapsible key={i} label="Thinking" className="pyre-agent-thinking">
                  {item.text}
                </Collapsible>
              );
            case "compacted":
              return (
                <Collapsible key={i} label="Context compacted" className="pyre-agent-compacted">
                  <Markdown text={item.summary} />
                </Collapsible>
              );
            case "error":
              return (
                <div key={i} className="pyre-agent-error">
                  {item.text}
                </div>
              );
            case "tool":
              if (item.name === "update_plan" && item.status !== "approval") return null;
              return (
                <ToolCard key={i} item={item} onOpenPath={(p) => onOpenFile(absolute(p))} onRespond={respond} />
              );
          }
        })}
        {compacting && <div className="pyre-agent-status">Compacting conversation...</div>}
        {running && !compacting && items[items.length - 1]?.kind !== "assistant" && (
          <div className="pyre-agent-working">
            <span />
            <span />
            <span />
          </div>
        )}
        {planReady && !running && (
          <div className="pyre-agent-row pyre-agent-plan-ready">
            <button
              type="button"
              className="atom-btn sm primary"
              onClick={() => {
                setPlanMode(false);
                void dispatch(EXECUTE_PLAN, false);
              }}
            >
              <Octicon name="playback-play" size={10} />
              <span>Execute plan</span>
            </button>
            <span className="pyre-agent-hint">or reply to refine it</span>
          </div>
        )}
      </div>

      {todos.length > 0 && <TodoList todos={todos} />}

      <div className="pyre-agent-composer">
        {queued && (
          <div className="pyre-agent-queued">
            <span className="pyre-agent-grow">Queued: {queued}</span>
            <button
              type="button"
              className="atom-icon-btn"
              title="Remove queued message"
              onClick={() => {
                queuedRef.current = null;
                setQueued(null);
              }}
            >
              <Octicon name="x" size={12} />
            </button>
          </div>
        )}
        {slashMatches.length > 0 && (
          <div className="pyre-agent-slash">
            {slashMatches.map((c, i) => (
              <button
                key={c.name}
                type="button"
                className={i === Math.min(slashIndex, slashMatches.length - 1) ? "active" : ""}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setInput(`${c.name} `);
                }}
              >
                <strong>{c.name}</strong>
                <span>{c.hint}</span>
              </button>
            ))}
          </div>
        )}
        <textarea
          className={`atom-input pyre-agent-input ${planMode ? "plan" : ""}`}
          value={input}
          rows={Math.min(8, Math.max(2, input.split("\n").length))}
          placeholder={
            !rootPath
              ? "Open a project folder to start"
              : running
                ? "Agent is working. Type to queue a message..."
                : planMode
                  ? "Describe the task to plan..."
                  : "Ask the agent... (/ for commands)"
          }
          onChange={(e) => {
            setInput(e.target.value);
            setSlashIndex(0);
          }}
          onKeyDown={(e) => {
            if (slashMatches.length > 0) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const delta = e.key === "ArrowDown" ? 1 : -1;
                setSlashIndex((i) => (i + delta + slashMatches.length) % slashMatches.length);
                return;
              }
              const pick = slashMatches[Math.min(slashIndex, slashMatches.length - 1)];
              if ((e.key === "Tab" || e.key === "Enter") && pick && pick.name !== input.trim()) {
                e.preventDefault();
                setInput(`${pick.name} `);
                return;
              }
            }
            if (e.key === "Tab" && e.shiftKey) {
              e.preventDefault();
              setPlanMode((v) => !v);
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="pyre-agent-row pyre-agent-composer-bar">
          <button
            type="button"
            className={`pyre-agent-chip ${planMode ? "on" : ""}`}
            title="Plan mode: read-only investigation and a plan to approve (Shift+Tab)"
            onClick={() => setPlanMode((v) => !v)}
          >
            <Octicon name="checklist" size={11} />
            Plan
          </button>
          {config && (
            <AtomSelect
              size="sm"
              value={preset}
              options={modeOptions}
              onChange={(v) => {
                const p = MODE_PRESETS.find((m) => m.value === v);
                if (p) void saveConfig({ ...config, permissions: { edit: p.edit, terminal: p.terminal } });
              }}
              ariaLabel="Permission mode"
            />
          )}
          <div className="pyre-agent-grow" />
          {windowSize > 0 && <ContextMeter used={context.used} window={windowSize} onCompact={compactNow} />}
          {running ? (
            <button type="button" className="atom-btn sm danger" onClick={stop}>
              <Octicon name="primitive-square" size={10} />
              <span>Stop</span>
            </button>
          ) : (
            <button type="button" className="atom-btn sm primary" disabled={!input.trim()} onClick={submit}>
              <Octicon name="arrow-up" size={11} />
              <span>Send</span>
            </button>
          )}
        </div>
        {config && config.profiles.length > 0 && (
          <div className="pyre-agent-row pyre-agent-composer-bar">
            <AtomSelect
              size="sm"
              value={config.active_profile ?? ""}
              options={config.profiles.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(v) => void saveConfig({ ...config, active_profile: String(v) })}
              ariaLabel="Profile"
            />
            {active && modelOptions.length > 0 && (
              <div className="pyre-agent-grow">
                <AtomSelect
                  size="sm"
                  value={active.model}
                  options={modelOptions}
                  onChange={(v) =>
                    void saveConfig({
                      ...config,
                      profiles: config.profiles.map((p) => (p.id === active.id ? { ...p, model: String(v) } : p)),
                    })
                  }
                  ariaLabel="Model"
                />
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );

  const renderHistory = () => (
    <div className="pyre-agent-history">
      <div className="pyre-agent-settings-head">
        <button type="button" className="atom-icon-btn" title="Back to chat" onClick={() => setView("chat")}>
          <Octicon name="arrow-left" size={14} />
        </button>
        <span>Chats in this project</span>
      </div>
      {sessions.length === 0 && <div className="pyre-agent-hint">No saved chats yet.</div>}
      {sessions.map((s) => (
        <div
          key={s.id}
          className={`pyre-agent-history-item ${s.id === sessionRef.current ? "current" : ""}`}
          role="button"
          tabIndex={0}
          onClick={() => void openSession(s.id)}
          onKeyDown={(e) => e.key === "Enter" && void openSession(s.id)}
        >
          <div className="pyre-agent-grow">
            <div className="pyre-agent-history-title">{s.title || "Untitled chat"}</div>
            <div className="pyre-agent-hint">
              {timeAgo(s.updated)} · {s.turns} message{s.turns === 1 ? "" : "s"}
            </div>
          </div>
          <button
            type="button"
            className="atom-icon-btn"
            title="Delete chat"
            onClick={(e) => {
              e.stopPropagation();
              void deleteSession(s.id);
            }}
          >
            <Octicon name="trashcan" size={12} />
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <aside className="atom-dock right pyre-agent" style={{ width: `${width}px` }}>
      <div className="pyre-agent-header">
        <Octicon name="hubot" size={14} />
        <span className="pyre-agent-title" title={title}>
          {title || "Agent"}
        </span>
        <button type="button" className="atom-icon-btn" title="Chat history" onClick={() => void openHistory()}>
          <Octicon name="history" size={14} />
        </button>
        <button
          type="button"
          className="atom-icon-btn"
          title="New chat"
          onClick={() => {
            if (running) stop();
            newChat();
          }}
        >
          <Octicon name="plus" size={14} />
        </button>
        <button
          type="button"
          className="atom-icon-btn"
          title="Agent settings"
          onClick={() => {
            setView((v) => (v === "settings" ? "chat" : "settings"));
            refreshInstructions();
          }}
        >
          <Octicon name="gear" size={14} />
        </button>
        <button type="button" className="atom-icon-btn" title="Close (Ctrl+Shift+I)" onClick={onClose}>
          <Octicon name="x" size={14} />
        </button>
      </div>

      {view === "settings" && config ? (
        <AgentSettings
          config={config}
          instructions={instructions}
          onSaveConfig={saveConfig}
          onSetKey={setKey}
          onOpenInstructions={(p, e) => void openInstructions(p, e)}
          onNotify={onNotify}
          onBack={() => setView("chat")}
        />
      ) : view === "history" ? (
        renderHistory()
      ) : (
        renderChat()
      )}
    </aside>
  );
};
