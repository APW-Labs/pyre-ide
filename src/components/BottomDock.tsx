import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BottomDockTab, InterpreterMetadata, ProjectSearchMatch } from "../types/atom";
import { Octicon } from "./Octicon";

interface LogItem {
  kind: "stdout" | "stderr" | "info" | "exit";
  text: string;
}

interface BottomDockProps {
  open: boolean;
  height: number;
  activeTab: BottomDockTab;
  rootPath: string;
  logs: LogItem[];
  activePid: number | null;
  pythonPath: string;
  scriptPath: string;
  interpreters: InterpreterMetadata[];
  loadingInterpreters: boolean;
  onChangeTab: (tab: BottomDockTab) => void;
  onClose: () => void;
  onChangePythonPath: (v: string) => void;
  onChangeScriptPath: (v: string) => void;
  onRunScript: () => void;
  onStopScript: () => void;
  onClearLogs: () => void;
  onRescanInterpreters: () => void;
  onOpenSearchMatch: (filePath: string, lineNumber: number) => void;
  onNotify: (msg: string) => void;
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
  onChangeTab,
  onClose,
  onChangePythonPath,
  onChangeScriptPath,
  onRunScript,
  onStopScript,
  onClearLogs,
  onRescanInterpreters,
  onOpenSearchMatch,
  onNotify,
}) => {
  const logsEndRef = useRef<HTMLDivElement | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<ProjectSearchMatch[]>([]);

  const [venvName, setVenvName] = useState(".venv");
  const [creatingVenv, setCreatingVenv] = useState(false);

  useEffect(() => {
    if (open && activeTab === "console") {
      logsEndRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [logs, open, activeTab]);

  if (!open) return null;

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
      onNotify(`Project search failed: ${String(err)}`);
    } finally {
      setSearching(false);
    }
  };

  const handleCreateVenv = async () => {
    if (!rootPath || !venvName.trim()) return;
    setCreatingVenv(true);
    try {
      await invoke("create_venv_command", {
        projectPath: rootPath,
        venvName: venvName.trim(),
      });
      onNotify(`Created virtual environment "${venvName.trim()}"`);
      onRescanInterpreters();
    } catch (err) {
      onNotify(`Failed to create venv: ${String(err)}`);
    } finally {
      setCreatingVenv(false);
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
            <Octicon name="terminal" size={13} />
            <span>Python Console</span>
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
            className={`atom-dock-tab ${activeTab === "environments" ? "active" : ""}`}
            onClick={() => onChangeTab("environments")}
          >
            <Octicon name="server" size={13} />
            <span>Python Environments ({interpreters.length})</span>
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
                  className="atom-input"
                  style={{ height: "23px", flex: 1, minWidth: "130px" }}
                  value={pythonPath}
                  onChange={(e) => onChangePythonPath(e.target.value)}
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "6px", flex: 1.4 }}>
                <span style={{ color: "var(--text-color-subtle)", fontSize: "11px" }}>
                  Script:
                </span>
                <input
                  className="atom-input"
                  style={{ height: "23px", flex: 1, minWidth: "160px" }}
                  value={scriptPath}
                  onChange={(e) => onChangeScriptPath(e.target.value)}
                />
              </label>
              {activePid !== null ? (
                <button
                  type="button"
                  className="atom-btn single"
                  style={{ height: "23px", color: "#e06c75", borderColor: "#e06c75" }}
                  onClick={onStopScript}
                >
                  <Octicon name="stop" size={11} />
                  <span>Stop ({activePid})</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="atom-btn primary"
                  style={{ height: "23px" }}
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
                  Ready. Open a Python file or set a script path and press Run (F5).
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
          </>
        )}

        {activeTab === "search" && (
          <>
            <div className="atom-console-toolbar">
              <input
                className="atom-input"
                style={{ height: "24px", flex: 1 }}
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
                className={`atom-btn single ${searchCaseSensitive ? "selected" : ""}`}
                style={{ height: "24px" }}
                onClick={() => setSearchCaseSensitive((v) => !v)}
              >
                Aa
              </button>
              <button
                type="button"
                className="atom-btn primary"
                style={{ height: "24px" }}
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
                      <span style={{ color: "var(--accent-color)", marginRight: "8px" }}>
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

        {activeTab === "environments" && (
          <>
            <div className="atom-console-toolbar">
              <button
                type="button"
                className="atom-btn single"
                style={{ height: "24px" }}
                onClick={onRescanInterpreters}
                disabled={loadingInterpreters}
              >
                <Octicon name="sync" size={12} />
                <span>{loadingInterpreters ? "Scanning..." : "Re-scan Interpreters"}</span>
              </button>
              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
                <input
                  className="atom-input"
                  style={{ height: "24px", width: "130px" }}
                  placeholder="Venv name (.venv)"
                  value={venvName}
                  onChange={(e) => setVenvName(e.target.value)}
                />
                <button
                  type="button"
                  className="atom-btn primary"
                  style={{ height: "24px" }}
                  onClick={handleCreateVenv}
                  disabled={creatingVenv || !rootPath}
                >
                  <Octicon name="plus" size={12} />
                  <span>{creatingVenv ? "Creating..." : "Create Venv"}</span>
                </button>
              </div>
            </div>
            <div className="atom-console-output" style={{ padding: "6px 10px" }}>
              {interpreters.length === 0 ? (
                <div style={{ color: "var(--text-color-subtle)" }}>
                  No Python interpreters detected yet.
                </div>
              ) : (
                interpreters.map((interp, idx) => {
                  const exe = interp.executable || interp.path || "";
                  const isActive = exe && exe === pythonPath;
                  return (
                    <div
                      key={idx}
                      className={`atom-select-item ${isActive ? "selected" : ""}`}
                      style={{ padding: "6px 10px" }}
                      onClick={() => {
                        if (exe) {
                          onChangePythonPath(exe);
                          onNotify(`Active interpreter set to ${exe}`);
                        }
                      }}
                    >
                      <div>
                        <div className="atom-select-primary">{exe || JSON.stringify(interp)}</div>
                        <div className="atom-select-secondary">
                          {interp.version || "Python"} · {interp.environment_type || "System"}
                        </div>
                      </div>
                      {isActive && (
                        <span style={{ color: "var(--status-success)", fontSize: "11px" }}>
                          Active
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
