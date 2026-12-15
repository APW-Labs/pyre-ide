import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  BottomDockTab,
  InterpreterMetadata,
  ProjectSearchMatch,
  PythonLocationItem,
} from "../types/atom";
import { Octicon } from "./Octicon";
import { AtomSelect } from "./AtomSelect";

export interface ConsoleLogItem {
  kind: "stdout" | "stderr" | "stdin" | "info" | "exit";
  text: string;
}

interface TerminalOutputEvent {
  session_id: number;
  data: string;
}

interface TerminalExitEvent {
  session_id: number;
  exit_code: number | null;
}

function cleanTerminalChunk(raw: string): string {
  // Strip OSC sequences (window title etc.) and CSI ANSI escape codes cleanly
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "");
}

function appendTerminalOutput(prev: string, chunk: string): string {
  let buf = prev;
  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk[i];
    if (ch === "\x08" || ch === "\x7f") {
      if (buf.length > 0 && !buf.endsWith("\n")) {
        buf = buf.slice(0, -1);
      }
    } else if (ch !== "\x07") {
      buf += ch;
    }
  }
  return buf.length > 40000 ? buf.slice(-30000) : buf;
}

interface BottomDockProps {
  open: boolean;
  height: number;
  activeTab: BottomDockTab;
  rootPath: string;
  logs: ConsoleLogItem[];
  activePid: number | null;
  pythonPath: string;
  scriptPath: string;
  interpreters: InterpreterMetadata[];
  loadingInterpreters: boolean;
  references: PythonLocationItem[];
  referencesTitle: string;
  onChangeTab: (tab: BottomDockTab) => void;
  onClose: () => void;
  onChangePythonPath: (v: string) => void;
  onChangeScriptPath: (v: string) => void;
  onRunScript: () => void;
  onStopScript: () => void;
  onSendInput: (input: string) => void;
  onClearLogs: () => void;
  onRescanInterpreters: () => void;
  onOpenPipManager: () => void;
  onOpenSearchMatch: (filePath: string, lineNumber: number) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "warning" | "error") => void;
}

export const BottomDock: React.FC<BottomDockProps> = ({
  open,
  height,
  activeTab,
  rootPath,
  logs,
  activePid,
  pythonPath,
  scriptPath,
  interpreters,
  loadingInterpreters,
  references,
  referencesTitle,
  onChangeTab,
  onClose,
  onChangePythonPath,
  onChangeScriptPath,
  onRunScript,
  onStopScript,
  onSendInput,
  onClearLogs,
  onRescanInterpreters,
  onOpenPipManager,
  onOpenSearchMatch,
  onNotify,
}) => {
  const logsEndRef = useRef<HTMLDivElement | null>(null);
  const stdinInputRef = useRef<HTMLInputElement | null>(null);
  const termEndRef = useRef<HTMLDivElement | null>(null);
  const termScreenRef = useRef<HTMLDivElement | null>(null);

  const [stdinValue, setStdinValue] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<ProjectSearchMatch[]>([]);

  // Venv state
  const [venvName, setVenvName] = useState(".venv");
  const [basePython, setBasePython] = useState("python3");
  const [creatingVenv, setCreatingVenv] = useState(false);

  // Terminal state
  const [termSessionId, setTermSessionId] = useState<number | null>(null);
  const [termOutput, setTermOutput] = useState<string>("");
  const [termCommand, setTermCommand] = useState("");
  const termSessionRef = useRef<number | null>(null);
  termSessionRef.current = termSessionId;

  useEffect(() => {
    if (open && activeTab === "console") {
      logsEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [logs, open, activeTab]);

  useEffect(() => {
    if (open && activeTab === "terminal") {
      termEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [termOutput, open, activeTab]);

  const startTerminal = useCallback(async () => {
    if (termSessionRef.current !== null) {
      await invoke("stop_terminal_session", { sessionId: termSessionRef.current }).catch(() => {});
    }
    setTermOutput("");
    try {
      const sid = await invoke<number>("start_terminal_session", {
        cwd: rootPath || null,
        pythonPath: pythonPath || null,
      });
      setTermSessionId(sid);
    } catch (err) {
      setTermOutput(`[Failed to start shell: ${String(err)}]\n`);
    }
  }, [rootPath, pythonPath]);

  // Auto-start terminal when user switches to Terminal tab for the first time
  useEffect(() => {
    if (open && activeTab === "terminal" && termSessionId === null) {
      startTerminal();
    }
  }, [open, activeTab, termSessionId, startTerminal]);

  // Listen to terminal output/exit
  useEffect(() => {
    const u1 = listen<TerminalOutputEvent>("terminal-output", (ev) => {
      if (ev.payload.session_id !== termSessionRef.current) return;
      const cleaned = cleanTerminalChunk(ev.payload.data);
      if (cleaned) {
        setTermOutput((prev) => appendTerminalOutput(prev, cleaned));
      }
    });
    const u2 = listen<TerminalExitEvent>("terminal-exit", (ev) => {
      if (ev.payload.session_id !== termSessionRef.current) return;
      setTermSessionId(null);
      setTermOutput((prev) => `${prev}\n[Shell exited with code ${ev.payload.exit_code ?? 0}]\n`);
    });
    return () => {
      u1.then((fn) => fn());
      u2.then((fn) => fn());
    };
  }, []);

  if (!open) return null;

  const submitStdin = () => {
    if (activePid === null) return;
    onSendInput(stdinValue);
    setStdinValue("");
    stdinInputRef.current?.focus();
  };

  const sendRawToTerminal = async (data: string) => {
    if (termSessionId === null) return;
    try {
      await invoke("write_terminal_input", { sessionId: termSessionId, input: data });
    } catch {
      // ignore closed terminal errors
    }
  };

  const submitTermCommand = async () => {
    if (termSessionId === null) {
      await startTerminal();
      return;
    }
    const cmd = termCommand;
    setTermCommand("");
    await sendRawToTerminal(`${cmd}\n`);
  };

  const handleTerminalKeyDown = async (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (termSessionId === null) return;
    if (e.ctrlKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      await sendRawToTerminal("\x03");
    } else if (e.ctrlKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      await sendRawToTerminal("\x04");
    } else if (e.ctrlKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      setTermOutput("");
      await sendRawToTerminal("\x0c");
    } else if (e.ctrlKey && e.key.toLowerCase() === "v") {
      e.preventDefault();
      const text = await navigator.clipboard?.readText().catch(() => "");
      if (text) await sendRawToTerminal(text);
    } else if (e.key === "Enter") {
      e.preventDefault();
      await sendRawToTerminal("\r");
    } else if (e.key === "Backspace") {
      e.preventDefault();
      await sendRawToTerminal("\x7f");
    } else if (e.key === "Tab") {
      e.preventDefault();
      await sendRawToTerminal("\t");
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      await sendRawToTerminal("\x1b[A");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      await sendRawToTerminal("\x1b[B");
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      await sendRawToTerminal("\x1b[C");
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      await sendRawToTerminal("\x1b[D");
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      await sendRawToTerminal(e.key);
    }
  };

  const runProjectSearch = async () => {
    if (!rootPath || !searchQuery.trim()) {
      setMatches([]);
      return;
    }
    setSearching(true);
    try {
      const res = await invoke<ProjectSearchMatch[]>("search_in_project", {
        rootPath,
        query: searchQuery,
        caseSensitive: searchCaseSensitive,
        maxResults: 250,
      });
      setMatches(res);
    } catch (err) {
      onNotify(`Project search failed: ${String(err)}`, "error");
    } finally {
      setSearching(false);
    }
  };

  const handleCreateVenv = async () => {
    if (!rootPath || !venvName.trim()) return;
    setCreatingVenv(true);
    try {
      const meta = await invoke<{ venv_path: string; python_executable: string }>(
        "create_venv_advanced",
        {
          projectPath: rootPath,
          venvName: venvName.trim(),
          basePython: basePython || null,
        }
      );
      onNotify(`Created virtual environment "${venvName.trim()}"`, "success");
      if (meta.python_executable) {
        onChangePythonPath(meta.python_executable);
      }
      onRescanInterpreters();
    } catch (err) {
      onNotify(`Failed to create venv: ${String(err)}`, "error");
    } finally {
      setCreatingVenv(false);
    }
  };

  const handleDeleteVenv = async (interp: InterpreterMetadata) => {
    if (!rootPath || !interp.prefix) return;
    const ok = window.confirm(
      `Delete virtual environment "${interp.name}" at ${interp.prefix}?`
    );
    if (!ok) return;
    try {
      await invoke("delete_venv_command", {
        projectPath: rootPath,
        venvPrefix: interp.prefix,
      });
      onNotify(`Deleted virtual environment "${interp.name}"`, "info");
      if (pythonPath === interp.executable) {
        const fallback = interpreters.find((i) => i.executable !== interp.executable);
        if (fallback) onChangePythonPath(fallback.executable);
      }
      onRescanInterpreters();
    } catch (err) {
      onNotify(`Delete failed: ${String(err)}`, "error");
    }
  };

  return (
    <section className="atom-dock bottom" style={{ height: `${height}px` }}>
      <div className="atom-dock-tabs">
        <div className="atom-dock-tab-list">
          <button
            type="button"
            className={`atom-dock-tab ${activeTab === "console" ? "active" : ""}`}
            onClick={() => onChangeTab("console")}
          >
            <Octicon name="playback-play" size={12} />
            <span>Python Console</span>
          </button>
          <button
            type="button"
            className={`atom-dock-tab ${activeTab === "terminal" ? "active" : ""}`}
            onClick={() => onChangeTab("terminal")}
          >
            <Octicon name="terminal" size={13} />
            <span>Terminal</span>
          </button>
          <button
            type="button"
            className={`atom-dock-tab ${activeTab === "search" ? "active" : ""}`}
            onClick={() => onChangeTab("search")}
          >
            <Octicon name="search" size={13} />
            <span>Project Find ({matches.length})</span>
          </button>
          <button
            type="button"
            className={`atom-dock-tab ${activeTab === "references" ? "active" : ""}`}
            onClick={() => onChangeTab("references")}
          >
            <Octicon name="link" size={13} />
            <span>References ({references.length})</span>
          </button>
          <button
            type="button"
            className={`atom-dock-tab ${activeTab === "environments" ? "active" : ""}`}
            onClick={() => onChangeTab("environments")}
          >
            <Octicon name="server" size={13} />
            <span>Python &amp; Venv ({interpreters.length})</span>
          </button>
        </div>

        <button
          type="button"
          className="atom-icon-btn"
          title="Close Bottom Dock (Ctrl+`)"
          onClick={onClose}
        >
          <Octicon name="x" size={14} />
        </button>
      </div>

      <div className="atom-dock-body">
        {activeTab === "console" && (
          <>
            <div className="atom-console-toolbar">
              <label style={{ display: "flex", alignItems: "center", gap: "6px", flex: 1 }}>
                <span style={{ color: "var(--text-color-subtle)", fontSize: "11px" }}>
                  Python:
                </span>
                <input
                  className="atom-input sm"
                  style={{ flex: 1, minWidth: "130px" }}
                  value={pythonPath}
                  onChange={(e) => onChangePythonPath(e.target.value)}
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "6px", flex: 1.4 }}>
                <span style={{ color: "var(--text-color-subtle)", fontSize: "11px" }}>
                  Script:
                </span>
                <input
                  className="atom-input sm"
                  style={{ flex: 1, minWidth: "160px" }}
                  value={scriptPath}
                  onChange={(e) => onChangeScriptPath(e.target.value)}
                />
              </label>
              {activePid !== null ? (
                <button
                  type="button"
                  className="atom-btn sm danger"
                  onClick={onStopScript}
                >
                  <Octicon name="stop" size={11} />
                  <span>Stop ({activePid})</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="atom-btn sm primary"
                  onClick={onRunScript}
                >
                  <Octicon name="playback-play" size={11} />
                  <span>Run</span>
                </button>
              )}
              <button
                type="button"
                className="atom-icon-btn"
                title="Clear Console"
                onClick={onClearLogs}
              >
                <Octicon name="trashcan" size={13} />
              </button>
            </div>

            <div className="atom-console-output">
              {logs.length === 0 ? (
                <div style={{ color: "var(--text-color-subtle)" }}>
                  Ready. Open a Python file or set a script path and press Run (F5). Interactive{" "}
                  <code>input()</code> prompts can be answered below.
                </div>
              ) : (
                logs.map((entry, idx) => (
                  <div key={idx} className={`atom-log-line ${entry.kind}`}>
                    {entry.text}
                  </div>
                ))
              )}
              <div ref={logsEndRef} />
            </div>

            <div className={`atom-console-input-bar ${activePid !== null ? "active" : ""}`}>
              <span className="atom-console-prompt-badge" aria-hidden="true">
                <Octicon name="chevron-right" size={12} />
                <span>stdin</span>
              </span>
              <input
                ref={stdinInputRef}
                type="text"
                className="atom-console-stdin-input"
                disabled={activePid === null}
                placeholder={
                  activePid !== null
                    ? `Send input to PID ${activePid} (press Enter)...`
                    : "Run a Python script (F5) to send stdin input..."
                }
                value={stdinValue}
                onChange={(e) => setStdinValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitStdin();
                  }
                }}
              />
              <button
                type="button"
                className="atom-btn sm primary"
                disabled={activePid === null}
                onClick={submitStdin}
              >
                Send
              </button>
            </div>
          </>
        )}

        {activeTab === "terminal" && (
          <>
            <div className="atom-console-toolbar">
              <span className="atom-sdk-badge ok">
                {termSessionId !== null ? `bash (session #${termSessionId})` : "stopped"}
              </span>
              <span
                className="atom-select-secondary"
                style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {rootPath || "~"}
              </span>
              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
                <button
                  type="button"
                  className="atom-btn sm"
                  onClick={() => sendRawToTerminal("\x03")}
                  disabled={termSessionId === null}
                  title="Send Interrupt (Ctrl+C)"
                >
                  Ctrl+C
                </button>
                <button
                  type="button"
                  className="atom-btn sm"
                  onClick={startTerminal}
                >
                  <Octicon name="sync" size={12} />
                  <span>Restart Shell</span>
                </button>
                <button
                  type="button"
                  className="atom-icon-btn"
                  title="Clear Terminal"
                  onClick={() => setTermOutput("")}
                >
                  <Octicon name="trashcan" size={13} />
                </button>
              </div>
            </div>

            <div
              ref={termScreenRef}
              tabIndex={0}
              className="atom-terminal-screen"
              onKeyDown={handleTerminalKeyDown}
              onClick={() => termScreenRef.current?.focus()}
            >
              <pre className="atom-terminal-pre">
                {termOutput || "Starting interactive shell..."}
              </pre>
              <div ref={termEndRef} />
            </div>

            <div className="atom-console-input-bar active">
              <span className="atom-console-prompt-badge" aria-hidden="true">
                <span>$</span>
              </span>
              <input
                type="text"
                className="atom-console-stdin-input"
                placeholder="Type a shell command (or click terminal pane to type interactively)..."
                value={termCommand}
                onChange={(e) => setTermCommand(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitTermCommand();
                  }
                }}
              />
              <button
                type="button"
                className="atom-btn sm primary"
                onClick={submitTermCommand}
              >
                Execute
              </button>
            </div>
          </>
        )}

        {activeTab === "search" && (
          <>
            <div className="atom-console-toolbar">
              <input
                className="atom-input sm"
                style={{ flex: 1 }}
                placeholder="Search in project files (Enter to search)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runProjectSearch();
                  }
                }}
              />
              <button
                type="button"
                className={`atom-btn sm single ${searchCaseSensitive ? "selected" : ""}`}
                onClick={() => setSearchCaseSensitive((v) => !v)}
              >
                Aa
              </button>
              <button
                type="button"
                className="atom-btn sm primary"
                onClick={runProjectSearch}
                disabled={searching}
              >
                {searching ? "Searching..." : "Find in Project"}
              </button>
            </div>
            <div className="atom-console-output" style={{ padding: "4px 0" }}>
              {matches.length === 0 ? (
                <div style={{ padding: "8px 12px", color: "var(--text-color-subtle)" }}>
                  {searching
                    ? "Scanning project files..."
                    : "Enter a query to search across files in the open project."}
                </div>
              ) : (
                matches.map((m, idx) => (
                  <div
                    key={`${m.file_path}:${m.line_number}:${idx}`}
                    className="atom-select-item"
                    style={{ padding: "5px 12px" }}
                    onClick={() => onOpenSearchMatch(m.file_path, m.line_number)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ color: "var(--accent-only-text-color)", marginRight: "8px" }}>
                        {m.relative_path}:{m.line_number}
                      </span>
                      <span style={{ color: "var(--text-color)" }}>{m.line_text}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {activeTab === "references" && (
          <>
            <div className="atom-console-toolbar">
              <span className="atom-control-title" style={{ fontSize: "12px" }}>
                {referencesTitle || "Symbol Locations"}
              </span>
              <span className="atom-select-secondary">
                ({references.length} match{references.length === 1 ? "" : "es"})
              </span>
            </div>
            <div className="atom-console-output" style={{ padding: "4px 0" }}>
              {references.length === 0 ? (
                <div style={{ padding: "8px 12px", color: "var(--text-color-subtle)" }}>
                  Right-click or two-finger tap a symbol in Python and choose Go to Implementation
                  or Find All References.
                </div>
              ) : (
                references.map((loc, idx) => (
                  <div
                    key={`${loc.file_path}:${loc.line}:${loc.col}:${idx}`}
                    className="atom-select-item"
                    style={{ padding: "6px 12px" }}
                    onClick={() => onOpenSearchMatch(loc.file_path, loc.line)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <span className="atom-sdk-badge venv" style={{ marginRight: "8px" }}>
                        {loc.kind}
                      </span>
                      <span style={{ color: "var(--accent-only-text-color)", marginRight: "8px" }}>
                        {loc.relative_path}:{loc.line}
                      </span>
                      <span style={{ color: "var(--text-color)" }}>{loc.preview}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {activeTab === "environments" && (
          <>
            <div className="atom-console-toolbar" style={{ flexWrap: "wrap" }}>
              <button
                type="button"
                className="atom-btn sm"
                onClick={onRescanInterpreters}
                disabled={loadingInterpreters}
              >
                <Octicon name="sync" size={12} />
                <span>{loadingInterpreters ? "Scanning..." : "Re-scan"}</span>
              </button>
              <button
                type="button"
                className="atom-btn sm primary"
                onClick={onOpenPipManager}
              >
                <Octicon name="package" size={12} />
                <span>Open Pip Manager</span>
              </button>
              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
                <AtomSelect
                  size="sm"
                  ariaLabel="Base Python interpreter for new venv"
                  value={basePython}
                  onChange={(val) => setBasePython(String(val))}
                  options={[
                    { value: "python3", label: "Base: python3" },
                    ...interpreters
                      .filter((i) => !i.is_project_local)
                      .map((i) => ({
                        value: i.executable,
                        label: `Base: Python ${i.version} (${i.name})`,
                      })),
                  ]}
                />
                <input
                  className="atom-input sm"
                  style={{ width: "110px" }}
                  placeholder=".venv"
                  value={venvName}
                  onChange={(e) => setVenvName(e.target.value)}
                />
                <button
                  type="button"
                  className="atom-btn sm primary"
                  onClick={handleCreateVenv}
                  disabled={creatingVenv || !rootPath}
                >
                  <Octicon name="plus" size={12} />
                  <span>{creatingVenv ? "Creating..." : "Create Venv"}</span>
                </button>
              </div>
            </div>
            <div className="atom-console-output" style={{ padding: "8px 10px" }}>
              {interpreters.length === 0 ? (
                <div style={{ color: "var(--text-color-subtle)" }}>
                  No Python interpreters detected yet.
                </div>
              ) : (
                <div className="atom-env-list">
                  {interpreters.map((interp, idx) => {
                    const exe = interp.executable || interp.path || "";
                    const isActive = exe && exe === pythonPath;
                    return (
                      <div
                        key={exe || idx}
                        className={`atom-env-card ${isActive ? "active" : ""}`}
                        onClick={() => {
                          if (exe) {
                            onChangePythonPath(exe);
                            onNotify(`Active interpreter set to ${interp.name} (${exe})`, "info");
                          }
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "7px", flexWrap: "wrap" }}>
                            <span className="atom-select-primary" style={{ fontWeight: 600 }}>
                              {interp.name || "Python"}
                            </span>
                            <span className={`atom-sdk-badge ${interp.is_project_local ? "venv" : "ok"}`}>
                              {interp.environment_type}
                            </span>
                            <span className="atom-sdk-badge">Python {interp.version}</span>
                            {interp.has_pip && <span className="atom-sdk-badge">pip</span>}
                            {isActive && <span className="atom-sdk-badge ok">Active</span>}
                          </div>
                          <div className="atom-select-secondary" style={{ marginTop: "3px" }}>
                            {exe}
                          </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="atom-btn sm"
                            onClick={() => {
                              onChangePythonPath(exe);
                              onOpenPipManager();
                            }}
                          >
                            Packages
                          </button>
                          {interp.is_project_local && interp.prefix && (
                            <button
                              type="button"
                              className="atom-btn sm danger"
                              title="Delete project virtual environment"
                              onClick={() => handleDeleteVenv(interp)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
