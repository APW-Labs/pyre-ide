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
  EditorContext,
  FileChange,
  formatCost,
  ImageAttachment,
  INIT_PROMPT,
  InstructionFiles,
  McpStatus,
  MODE_PRESETS,
  presetOf,
  SessionSummary,
  SessionView,
  SLASH_COMMANDS,
  Todo,
  transcriptToMarkdown,
} from "./types";
import type { AtomNotificationKind } from "../../types/atom";

interface AgentPanelProps {
  rootPath: string;
  width: number;
  editorContext: EditorContext | null;
  onClose: () => void;
  onOpenFile: (path: string, line?: number) => void;
  onFileChanged: (path: string) => void;
  onWorkspaceChanged: () => void;
  onNotify: (msg: string, kind?: AtomNotificationKind) => void;
}

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type View = "chat" | "settings" | "history" | "changes";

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

const MAX_LIVE = 20_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const readImage = (file: File) =>
  new Promise<ImageAttachment>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ media_type: file.type, data: url.slice(url.indexOf(",") + 1) });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const mentionAt = (text: string, caret: number) => {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[2].length - 1, query: match[2] } : null;
};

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
    case "delete_path":
      return { verb: "Delete", target: str(input.path), icon: "trashcan" };
    case "move_path":
      return { verb: "Move", target: `${str(input.from)} → ${str(input.to)}`, icon: "diff-renamed" };
    case "command_output":
      return { verb: "Check output", target: `#${String(input.id ?? "")}`, icon: "terminal" };
    case "stop_command":
      return { verb: "Stop", target: `#${String(input.id ?? "")}`, icon: "stop" };
    case "web_fetch":
      return { verb: "Fetch", target: str(input.url), icon: "globe" };
    case "task":
      return { verb: "Sub-agent", target: str(input.description), icon: "rocket" };
    case "update_plan":
      return { verb: "Update plan", target: "", icon: "checklist" };
    default:
      if (item.name.startsWith("mcp__")) {
        const [, server, tool] = item.name.split("__");
        return { verb: server ?? "MCP", target: tool ?? "", icon: "plug" };
      }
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
    return (
      <pre className="pyre-agent-cmd">{`$ ${str(input.command)}${input.background ? "  (background)" : ""}`}</pre>
    );
  }
  if (item.name === "task") {
    return <pre className="pyre-agent-cmd">{str(input.prompt)}</pre>;
  }
  if (item.name.startsWith("mcp__") || item.name === "web_fetch") {
    return <pre className="pyre-agent-cmd">{JSON.stringify(input, null, 2)}</pre>;
  }
  return null;
};

interface ToolCardProps {
  item: ToolItem;
  onOpenPath: (relative: string) => void;
  onRespond: (item: ToolItem, allow: boolean, always: boolean, feedback?: string, remember?: string) => void;
}

const CATEGORY_LABEL: Record<string, string> = {
  run_command: "commands",
  web_fetch: "web requests",
};

const ToolCard: React.FC<ToolCardProps> = ({ item, onOpenPath, onRespond }) => {
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState("");
  const { verb, target, icon } = toolTitle(item);
  const awaiting = item.status === "approval" && Boolean(item.approvalId);
  const isPath = ["read_file", "edit_file", "write_file", "delete_path"].includes(item.name);
  const category = CATEGORY_LABEL[item.name] ?? (item.name.startsWith("mcp__") ? "MCP tools" : "edits");
  const showLive = Boolean(item.live) && (item.status === "running" || (expanded && !item.output));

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
      {showLive && <pre className="pyre-agent-tool-output live">{item.live}</pre>}
      {expanded && item.output && <pre className="pyre-agent-tool-output">{item.output}</pre>}

      {awaiting && (
        <div className="pyre-agent-approval">
          <div className="pyre-agent-row">
            <button type="button" className="atom-btn sm primary" onClick={() => onRespond(item, true, false)}>
              Allow
            </button>
            {item.suggestion ? (
              <button
                type="button"
                className="atom-btn sm"
                title={`Add "${item.suggestion}" to the always-allowed commands`}
                onClick={() => onRespond(item, true, false, undefined, item.suggestion ?? undefined)}
              >
                Always allow <code>{item.suggestion}</code>
              </button>
            ) : (
              <button type="button" className="atom-btn sm" onClick={() => onRespond(item, true, true)}>
                Allow {category} for this chat
              </button>
            )}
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

const ContextMeter: React.FC<{ used: number; window: number; cost: number; onCompact: () => void }> = ({
  used,
  window,
  cost,
  onCompact,
}) => {
  const ratio = window > 0 ? Math.min(1, used / window) : 0;
  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  const level = ratio >= 0.85 ? "high" : ratio >= 0.6 ? "mid" : "low";
  return (
    <button
      type="button"
      className={`pyre-agent-context ${level}`}
      title={`Context: ${formatTokens(used)} / ${formatTokens(window)} tokens. Cost so far: ${formatCost(cost)}. Auto-compacts at 85%. Click to compact now.`}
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

const ChangesView: React.FC<{
  changes: FileChange[] | null;
  rootPath: string;
  onBack: () => void;
  onOpen: (path: string) => void;
  onRevert: (path: string) => void;
}> = ({ changes, rootPath, onBack, onOpen, onRevert }) => {
  const [open, setOpen] = useState<string | null>(null);
  const relative = (p: string) => (p.startsWith(rootPath) ? p.slice(rootPath.length).replace(/^[\\/]/, "") : p);
  return (
    <div className="pyre-agent-history">
      <div className="pyre-agent-settings-head">
        <button type="button" className="atom-icon-btn" title="Back to chat" onClick={onBack}>
          <Octicon name="arrow-left" size={14} />
        </button>
        <span>Changes in this chat</span>
      </div>
      {changes === null && <div className="pyre-agent-hint">Loading...</div>}
      {changes?.length === 0 && <div className="pyre-agent-hint">The agent has not changed any files in this chat.</div>}
      {changes?.map((c) => (
        <div key={c.path} className="pyre-agent-change">
          <div className="pyre-agent-row">
            <button
              type="button"
              className="pyre-agent-change-head"
              onClick={() => setOpen(open === c.path ? null : c.path)}
            >
              <Octicon name={open === c.path ? "chevron-down" : "chevron-right"} size={10} />
              <Octicon
                name={c.status === "added" ? "diff-added" : c.status === "deleted" ? "diff-removed" : "diff-modified"}
                size={12}
                className={`pyre-agent-change-icon ${c.status}`}
              />
              <span className="pyre-agent-grow" title={c.path}>
                {relative(c.path)}
              </span>
              <span className="pyre-agent-change-stat add">+{c.additions}</span>
              <span className="pyre-agent-change-stat del">-{c.deletions}</span>
            </button>
            {c.status !== "deleted" && (
              <button type="button" className="atom-icon-btn" title="Open file" onClick={() => onOpen(c.path)}>
                <Octicon name="link-external" size={12} />
              </button>
            )}
            <button type="button" className="atom-icon-btn" title="Revert this file" onClick={() => onRevert(c.path)}>
              <Octicon name="history" size={12} />
            </button>
          </div>
          {open === c.path && (
            <pre className="pyre-agent-diff">
              {c.diff.split("\n").map((l, i) => (
                <div
                  key={i}
                  className={l.startsWith("@@") ? "more" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : ""}
                >
                  {l || " "}
                </div>
              ))}
            </pre>
          )}
        </div>
      ))}
    </div>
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
  const [context, setContext] = useState({ used: 0, window: 0, cost: 0 });
  const [status, setStatus] = useState<string | null>(null);
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [changes, setChanges] = useState<FileChange[] | null>(null);
  const [projectFiles, setProjectFiles] = useState<string[] | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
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
    setContext({ used: v.context_tokens, window: v.context_window, cost: v.cost });
    setStatus(null);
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
    setContext({ used: 0, window: 0, cost: 0 });
    setStatus(null);
    setImages([]);
    setRunning(false);
    setCompacting(false);
    setPlanReady(false);
    queuedRef.current = null;
    setQueued(null);
    setView("chat");
  }, [rootPath]);

  useEffect(() => {
    setProjectFiles(null);
    if (!rootPath) return;
    const saved = localStorage.getItem(storageKey(rootPath));
    if (saved) void openSession(saved);
    else newChat();
  }, [rootPath]);

  const dispatch = useCallback(
    async (text: string, plan: boolean, attached: ImageAttachment[] = []) => {
      if (!rootPath) {
        onNotify("Open a project folder first", "warning");
        return;
      }
      stickRef.current = true;
      lastPlanRef.current = plan;
      setPlanReady(false);
      setStatus(null);
      setItems((prev) => [
        ...prev,
        { kind: "user", text, images: attached.map((img) => `data:${img.media_type};base64,${img.data}`) },
      ]);
      setRunning(true);
      try {
        const turn = await invoke<number>("agent_send", {
          sessionId: sessionRef.current,
          rootPath,
          text,
          plan,
          images: attached,
          context: propsRef.current.editorContext,
        });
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
          setStatus(null);
          setItems((prev) => appendStream(prev, "assistant", ev.delta));
          break;
        case "status":
          setStatus(ev.message);
          break;
        case "tool_output":
          setItems((prev) =>
            updateLastTool(prev, ev.id, (t) => {
              const live = (t.live ?? "") + ev.chunk;
              return { ...t, live: live.length > MAX_LIVE ? live.slice(live.length - MAX_LIVE) : live };
            })
          );
          break;
        case "thinking":
          setItems((prev) => appendStream(prev, "thinking", ev.delta));
          break;
        case "tool_start":
          setStatus(null);
          setItems((prev) => [...prev, { kind: "tool", id: ev.id, name: ev.name, input: ev.input ?? {}, status: "running" }]);
          break;
        case "approval": {
          const toolId = ev.id.slice(ev.session.length + 1);
          setItems((prev) =>
            updateLastTool(prev, toolId, (t) => ({ ...t, status: "approval", approvalId: ev.id, suggestion: ev.suggestion }))
          );
          break;
        }
        case "tool_end":
          setItems((prev) =>
            updateLastTool(prev, ev.id, (t) => ({
              ...t,
              status: ev.is_error ? "error" : "done",
              output: ev.output,
              live: undefined,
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
          setContext({ used: ev.used, window: ev.window, cost: ev.cost });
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
          setStatus(null);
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

  const respond = (item: ToolItem, allow: boolean, always: boolean, feedback?: string, remember?: string) => {
    if (!item.approvalId) return;
    const approvalId = item.approvalId;
    setItems((prev) => updateLastTool(prev, item.id, (t) => ({ ...t, status: "running", approvalId: undefined })));
    invoke("agent_respond", {
      approvalId,
      allow,
      always,
      remember: remember ?? null,
      feedback: feedback?.trim() || null,
    })
      .then(() => {
        if (remember) void invoke<AgentConfig>("agent_load_config").then(setConfig);
      })
      .catch((err) => onNotify(String(err), "warning"));
  };

  const openChanges = useCallback(async () => {
    setView("changes");
    setChanges(null);
    try {
      setChanges(await invoke<FileChange[]>("agent_changes", { sessionId: sessionRef.current }));
    } catch (err) {
      setChanges([]);
      onNotify(`Could not load changes: ${String(err)}`, "error");
    }
  }, [onNotify]);

  const revertFile = async (path: string) => {
    if (running) {
      onNotify("Stop the agent before reverting files", "warning");
      return;
    }
    if (!window.confirm(`Revert ${path.split(/[\\/]/).pop()} to how it was before this chat changed it?`)) return;
    try {
      setChanges(await invoke<FileChange[]>("agent_revert_file", { sessionId: sessionRef.current, path }));
      onNotify("File reverted", "success");
    } catch (err) {
      onNotify(`Revert failed: ${String(err)}`, "error");
    }
  };

  const exportChat = async () => {
    if (items.length === 0) {
      onNotify("Nothing to export yet", "info");
      return;
    }
    const base = (title || "agent-chat").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "agent-chat";
    try {
      const path = await invoke<string | null>("pick_save_path", { fileName: `${base}.md`, directory: rootPath || null });
      if (!path) return;
      await invoke("write_file_content", { filePath: path, content: transcriptToMarkdown(title, items) });
      onNotify(`Exported chat to ${path.split(/[\\/]/).pop()}`, "success");
    } catch (err) {
      onNotify(`Export failed: ${String(err)}`, "error");
    }
  };

  const showMcpStatus = async () => {
    try {
      const list = await invoke<McpStatus[]>("agent_mcp_status");
      const lines = list.map((s) => {
        const state = !s.enabled
          ? "disabled"
          : s.running
            ? `${s.tools.length} tools (${s.tools.join(", ")})`
            : `failed: ${s.error ?? "not started"}`;
        return `- **${s.name}**: ${state}`;
      });
      const text = lines.length ? lines.join("\n") : "No MCP servers configured. Add them in the agent settings.";
      setItems((prev) => [...prev, { kind: "assistant", text: `**MCP servers**\n\n${text}` }]);
    } catch (err) {
      onNotify(`MCP: ${String(err)}`, "error");
    }
  };

  const addImages = async (files: File[]) => {
    const accepted = files.filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
    if (accepted.length < files.length) onNotify("Only PNG, JPEG, GIF and WebP images are supported", "warning");
    const small = accepted.filter((f) => f.size <= MAX_IMAGE_BYTES);
    if (small.length < accepted.length) onNotify("Images larger than 5 MB were skipped", "warning");
    try {
      const loaded = await Promise.all(small.map(readImage));
      setImages((prev) => [...prev, ...loaded].slice(0, 10));
    } catch (err) {
      onNotify(`Could not read image: ${String(err)}`, "error");
    }
  };

  const thinkingOn = active
    ? active.provider === "anthropic"
      ? active.thinking
      : Boolean(active.reasoning_effort)
    : false;
  const toggleThinking = () => {
    if (!config || !active) return;
    const next =
      active.provider === "anthropic"
        ? { ...active, thinking: !active.thinking }
        : { ...active, reasoning_effort: active.reasoning_effort ? "" : "high" };
    void saveConfig({ ...config, profiles: config.profiles.map((p) => (p.id === active.id ? next : p)) });
  };

  const updateMention = (text: string, caret: number) => {
    const found = mentionAt(text, caret);
    setMention(found);
    setMentionIndex(0);
    if (found && projectFiles === null && rootPath) {
      setProjectFiles([]);
      invoke<{ relative_path: string }[]>("list_project_files", { rootPath, maxFiles: 20000 })
        .then((files) => setProjectFiles(files.map((f) => f.relative_path.replace(/\\/g, "/"))))
        .catch(() => setProjectFiles([]));
    }
  };

  const mentionMatches = (() => {
    if (!mention || !projectFiles) return [];
    const q = mention.query.toLowerCase();
    const scored = projectFiles
      .map((path) => {
        const lower = path.toLowerCase();
        const base = lower.slice(lower.lastIndexOf("/") + 1);
        const score = !q ? 2 : base.startsWith(q) ? 0 : base.includes(q) ? 1 : lower.includes(q) ? 2 : -1;
        return { path, score };
      })
      .filter((m) => m.score >= 0);
    scored.sort((a, b) => a.score - b.score || a.path.length - b.path.length);
    return scored.slice(0, 8).map((m) => m.path);
  })();

  const pickMention = (path: string) => {
    if (!mention) return;
    const end = mention.start + mention.query.length + 1;
    setInput(`${input.slice(0, mention.start)}@${path} ${input.slice(end)}`);
    setMention(null);
    const pos = mention.start + path.length + 2;
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(pos, pos);
    });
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
      case "/changes":
        void openChanges();
        return true;
      case "/export":
        void exportChat();
        return true;
      case "/mcp":
        void showMcpStatus();
        return true;
      case "/cost":
        onNotify(
          `This chat: ${formatCost(context.cost)}, context ${formatTokens(context.used)} / ${formatTokens(windowSize)} tokens`,
          "info"
        );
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
    if (!text && images.length === 0) return;
    if (text.startsWith("/")) {
      if (runSlash(text)) setInput("");
      return;
    }
    setInput("");
    setMention(null);
    if (images.length > 0) {
      if (running) {
        onNotify("Wait for the agent to finish before sending images", "warning");
        setInput(text);
        return;
      }
      const attached = images;
      setImages([]);
      void dispatch(text || "See the attached image.", planMode, attached);
      return;
    }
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
            <p className="pyre-agent-hint">Type / for commands and @ to attach files. Paste images with Ctrl+V.</p>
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
                  <div className="pyre-agent-user">
                    {item.images && item.images.length > 0 && (
                      <div className="pyre-agent-images">
                        {item.images.map((src, j) => (
                          <img key={j} src={src} alt="" />
                        ))}
                      </div>
                    )}
                    {item.text}
                  </div>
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
        {status && !compacting && <div className="pyre-agent-status">{status}</div>}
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
        {mention && mentionMatches.length > 0 && (
          <div className="pyre-agent-slash">
            {mentionMatches.map((path, i) => (
              <button
                key={path}
                type="button"
                className={i === Math.min(mentionIndex, mentionMatches.length - 1) ? "active" : ""}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickMention(path);
                }}
              >
                <strong>{path.slice(path.lastIndexOf("/") + 1)}</strong>
                <span>{path}</span>
              </button>
            ))}
          </div>
        )}
        {images.length > 0 && (
          <div className="pyre-agent-images pending">
            {images.map((img, i) => (
              <div key={i} className="pyre-agent-image">
                <img src={`data:${img.media_type};base64,${img.data}`} alt="" />
                <button
                  type="button"
                  title="Remove image"
                  onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                >
                  <Octicon name="x" size={10} />
                </button>
              </div>
            ))}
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
          ref={inputRef}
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
            updateMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
            if (files.length > 0) {
              e.preventDefault();
              void addImages(files);
            }
          }}
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.items).some((it) => it.type.startsWith("image/"))) e.preventDefault();
          }}
          onDrop={(e) => {
            const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
            if (files.length > 0) {
              e.preventDefault();
              void addImages(files);
            }
          }}
          onBlur={() => setMention(null)}
          onKeyDown={(e) => {
            if (mention && mentionMatches.length > 0) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const delta = e.key === "ArrowDown" ? 1 : -1;
                setMentionIndex((i) => (i + delta + mentionMatches.length) % mentionMatches.length);
                return;
              }
              if (e.key === "Tab" || e.key === "Enter") {
                e.preventDefault();
                pickMention(mentionMatches[Math.min(mentionIndex, mentionMatches.length - 1)]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMention(null);
                return;
              }
            }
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
          {active && (
            <button
              type="button"
              className={`pyre-agent-chip ${thinkingOn ? "on" : ""}`}
              title={
                active.provider === "anthropic"
                  ? `Extended thinking (${active.thinking_budget} token budget)`
                  : "High reasoning effort"
              }
              onClick={toggleThinking}
            >
              <Octicon name="light-bulb" size={11} />
              Think
            </button>
          )}
          {config && (
            <AtomSelect
              size="sm"
              value={preset}
              options={modeOptions}
              onChange={(v) => {
                const p = MODE_PRESETS.find((m) => m.value === v);
                if (p) {
                  void saveConfig({ ...config, permissions: { ...config.permissions, edit: p.edit, terminal: p.terminal } });
                }
              }}
              ariaLabel="Permission mode"
            />
          )}
          <div className="pyre-agent-grow" />
          {context.cost > 0 && <span className="pyre-agent-cost">{formatCost(context.cost)}</span>}
          {windowSize > 0 && (
            <ContextMeter used={context.used} window={windowSize} cost={context.cost} onCompact={compactNow} />
          )}
          {running ? (
            <button type="button" className="atom-btn sm danger" onClick={stop}>
              <Octicon name="primitive-square" size={10} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="atom-btn sm primary"
              disabled={!input.trim() && images.length === 0}
              onClick={submit}
            >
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
        <button type="button" className="atom-icon-btn" title="Changed files" onClick={() => void openChanges()}>
          <Octicon name="diff" size={14} />
        </button>
        <button type="button" className="atom-icon-btn" title="Export chat as Markdown" onClick={() => void exportChat()}>
          <Octicon name="markdown" size={14} />
        </button>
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
      ) : view === "changes" ? (
        <ChangesView
          changes={changes}
          rootPath={rootPath}
          onBack={() => setView("chat")}
          onOpen={(p) => onOpenFile(p)}
          onRevert={(p) => void revertFile(p)}
        />
      ) : (
        renderChat()
      )}
    </aside>
  );
};
