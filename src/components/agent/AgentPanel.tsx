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
  InstructionFiles,
  MODE_PRESETS,
  presetOf,
} from "./types";
import type { AtomNotificationKind } from "../../types/atom";

interface AgentPanelProps {
  rootPath: string;
  width: number;
  onClose: () => void;
  onOpenFile: (path: string, line?: number) => void;
  onFileChanged: (path: string) => void;
  onNotify: (msg: string, kind?: AtomNotificationKind) => void;
}

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

const AGENTS_TEMPLATE = `# AGENTS.md

Instructions for the Pyre agent working in this project.

## Project
- What this project does:
- How to run it:
- How to test it:

## Conventions
-
`;

const newSessionId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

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
  const awaiting = item.status === "approval";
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

const ThinkingBlock: React.FC<{ text: string }> = ({ text }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="pyre-agent-thinking">
      <button type="button" onClick={() => setOpen((v) => !v)}>
        <Octicon name={open ? "chevron-down" : "chevron-right"} size={10} />
        Thinking
      </button>
      {open && <div className="pyre-agent-thinking-body">{text}</div>}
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
  const [showSettings, setShowSettings] = useState(false);
  const [usage, setUsage] = useState({ context: 0, output: 0 });
  const sessionRef = useRef(newSessionId());
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const propsRef = useRef(props);
  propsRef.current = props;

  const sep = rootPath.includes("\\") ? "\\" : "/";
  const absolute = useCallback(
    (relative: string) =>
      /^([a-zA-Z]:[\\/]|\/)/.test(relative)
        ? relative
        : `${rootPath.replace(/[\\/]+$/, "")}${sep}${relative.replace(/^\.?[\\/]/, "").replace(/[\\/]/g, sep)}`,
    [rootPath, sep]
  );

  const refreshInstructions = useCallback(() => {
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
        case "usage":
          setUsage((u) => ({ context: ev.input_tokens + ev.output_tokens, output: u.output + ev.output_tokens }));
          break;
        case "error":
          setItems((prev) => [...prev, { kind: "error", text: ev.message }]);
          break;
        case "done":
          setRunning(false);
          setItems((prev) =>
            prev.map((it) =>
              it.kind === "tool" && (it.status === "running" || it.status === "approval")
                ? { ...it, status: "error", output: "Cancelled", approvalId: undefined }
                : it
            )
          );
          break;
      }
    });
    return () => {
      void unlisten.then((off) => off());
    };
  }, []);

  const resetChat = useCallback(() => {
    void invoke("agent_reset", { sessionId: sessionRef.current }).catch(() => undefined);
    sessionRef.current = newSessionId();
    setItems([]);
    setRunning(false);
    setUsage({ context: 0, output: 0 });
  }, []);

  const firstRoot = useRef(true);
  useEffect(() => {
    if (firstRoot.current) {
      firstRoot.current = false;
      return;
    }
    resetChat();
  }, [rootPath, resetChat]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [items]);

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

  const send = async () => {
    const text = input.trim();
    if (!text || running) return;
    if (!rootPath) {
      onNotify("Open a project folder first", "warning");
      return;
    }
    stickRef.current = true;
    setItems((prev) => [...prev, { kind: "user", text }]);
    setInput("");
    setRunning(true);
    try {
      await invoke("agent_send", { sessionId: sessionRef.current, rootPath, text });
    } catch (err) {
      setRunning(false);
      setItems((prev) => [...prev, { kind: "error", text: String(err) }]);
    }
  };

  const stop = () => void invoke("agent_cancel", { sessionId: sessionRef.current }).catch(() => undefined);

  const respond = (item: ToolItem, allow: boolean, always: boolean, feedback?: string) => {
    if (!item.approvalId) return;
    const approvalId = item.approvalId;
    setItems((prev) => updateLastTool(prev, item.id, (t) => ({ ...t, status: "running", approvalId: undefined })));
    invoke("agent_respond", { approvalId, allow, always, feedback: feedback?.trim() || null }).catch((err) =>
      onNotify(String(err), "warning")
    );
  };

  const active = config?.profiles.find((p) => p.id === config.active_profile) ?? null;
  const preset = config ? presetOf(config.permissions) : "ask";
  const modeOptions = [
    ...MODE_PRESETS.map((p) => ({ value: p.value, label: p.label })),
    ...(preset === "custom" ? [{ value: "custom", label: "Custom" }] : []),
  ];

  return (
    <aside className="atom-dock right pyre-agent" style={{ width: `${width}px` }}>
      <div className="pyre-agent-header">
        <span className="pyre-agent-title">
          <Octicon name="hubot" size={14} />
          Agent
        </span>
        <div className="pyre-agent-grow" />
        <button type="button" className="atom-icon-btn" title="New chat" onClick={resetChat}>
          <Octicon name="plus" size={14} />
        </button>
        <button
          type="button"
          className={`atom-icon-btn ${showSettings ? "selected" : ""}`}
          title="Agent settings"
          onClick={() => {
            setShowSettings((v) => !v);
            refreshInstructions();
          }}
        >
          <Octicon name="gear" size={14} />
        </button>
        <button type="button" className="atom-icon-btn" title="Close (Ctrl+Shift+I)" onClick={onClose}>
          <Octicon name="x" size={14} />
        </button>
      </div>

      {showSettings && config ? (
        <AgentSettings
          config={config}
          instructions={instructions}
          onSaveConfig={saveConfig}
          onSetKey={setKey}
          onOpenInstructions={(p, e) => void openInstructions(p, e)}
          onNotify={onNotify}
          onBack={() => setShowSettings(false)}
        />
      ) : (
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
                {!active?.has_key && active?.provider === "anthropic" && (
                  <button type="button" className="atom-btn sm primary" onClick={() => setShowSettings(true)}>
                    Add an API key
                  </button>
                )}
                {instructions?.project && <p className="pyre-agent-hint">Using {instructions.project.split(/[\\/]/).pop()}</p>}
              </div>
            )}
            {items.map((item, i) => {
              switch (item.kind) {
                case "user":
                  return (
                    <div key={i} className="pyre-agent-user">
                      {item.text}
                    </div>
                  );
                case "assistant":
                  return (
                    <div key={i} className="pyre-agent-assistant">
                      <Markdown text={item.text} />
                    </div>
                  );
                case "thinking":
                  return <ThinkingBlock key={i} text={item.text} />;
                case "error":
                  return (
                    <div key={i} className="pyre-agent-error">
                      {item.text}
                    </div>
                  );
                case "tool":
                  return (
                    <ToolCard
                      key={i}
                      item={item}
                      onOpenPath={(p) => onOpenFile(absolute(p))}
                      onRespond={respond}
                    />
                  );
              }
            })}
            {running && items[items.length - 1]?.kind !== "assistant" && (
              <div className="pyre-agent-working">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>

          <div className="pyre-agent-composer">
            <textarea
              className="atom-input pyre-agent-input"
              value={input}
              rows={Math.min(8, Math.max(2, input.split("\n").length))}
              placeholder={rootPath ? "Ask the agent... (Enter to send, Shift+Enter for a new line)" : "Open a project folder to start"}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="pyre-agent-row pyre-agent-composer-bar">
              {config && config.profiles.length > 0 && (
                <AtomSelect
                  size="sm"
                  value={config.active_profile ?? ""}
                  options={config.profiles.map((p) => ({ value: p.id, label: p.model ? `${p.name} · ${p.model}` : p.name }))}
                  onChange={(v) => void saveConfig({ ...config, active_profile: String(v) })}
                  ariaLabel="Profile"
                />
              )}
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
              {usage.context > 0 && (
                <span className="pyre-agent-usage" title="Context size of the last request · output tokens this chat">
                  {formatTokens(usage.context)} · {formatTokens(usage.output)} out
                </span>
              )}
              {running ? (
                <button type="button" className="atom-btn sm danger" onClick={stop}>
                  <Octicon name="primitive-square" size={10} />
                  <span>Stop</span>
                </button>
              ) : (
                <button type="button" className="atom-btn sm primary" disabled={!input.trim()} onClick={() => void send()}>
                  <Octicon name="arrow-up" size={11} />
                  <span>Send</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
};
