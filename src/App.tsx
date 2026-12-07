import { useState, useEffect, useRef } from "react";
import reactLogo from "./assets/react.svg";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";
import { listen } from "@tauri-apps/api/event";

interface InterpreterMetadata {
  executable?: string;
  path?: string;
  version?: string;
  environment_type?: string;
}

interface PythonExitEvent {
  pid: number;
  exit_code: number | null;
}

function App() {
  const [interpreters, setInterpreters] = useState<InterpreterMetadata[] | string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [activePid, setActivePid] = useState<number | null>(null);
  const [pythonPath, setPythonPath] = useState("/usr/bin/python3");
  const [scriptPath, setScriptPath] = useState("/tmp/pyre_loop_test.py");

  const logsEndRef = useRef<HTMLDivElement | null>(null);

  async function fetchInterpreters() {
    setLoading(true);
    setError("");

    try {
      const res = await invoke<any[]>("test_pyre_engine");
      setInterpreters(res);
    } catch (err) {
      console.error(err);
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }

  async function runTestScript() {
    setError("");
    setLogs((prev) => [...prev, `[INFO]: Starting ${scriptPath} with ${pythonPath}...`]);

    try {
      const pid = await invoke<number>("run_python_script_command", {
        pythonPath,
        scriptPath,
      });
      console.log("Started Python process with PID:", pid);
      setActivePid(pid);
    } catch (err) {
      console.error("Failed to run script:", err);
      setError(String(err));
      setActivePid(null);
    }
  }

  async function stopRunningScript() {
    if (activePid === null) return;
    setError("");

    try {
      await invoke("stop_python_script_command", { pid: activePid });
      setLogs((prev) => [...prev, `[INFO]: Stop signal sent for PID ${activePid}`]);
    } catch (err) {
      console.error("Failed to stop script:", err);
      setError(String(err));
    }
  }

  const logBufferRef = useRef<string[]>([]);

  useEffect(() => {
    fetchInterpreters();

    const pushLog = (entry: string) => {
      logBufferRef.current.push(entry);
    };

    const unlistenStdout = listen<string>("python-stdout", (event) => {
      pushLog(`[STDOUT]: ${event.payload}`);
    });

    const unlistenStderr = listen<string>("python-stderr", (event) => {
      pushLog(`[STDERR]: ${event.payload}`);
    });

    const unlistenExit = listen<PythonExitEvent>("python-exit", (event) => {
      pushLog(`[EXIT] PID ${event.payload.pid} finished with code: ${event.payload.exit_code ?? "N/A"}`);
      setActivePid((current) => (current === event.payload.pid ? null : current));
    });

    const flushInterval = window.setInterval(() => {
      if (logBufferRef.current.length > 0) {
        const batch = logBufferRef.current.splice(0, logBufferRef.current.length);
        setLogs((prev) => [...prev.slice(-450), ...batch]);
      }
    }, 80);

    return () => {
      window.clearInterval(flushInterval);
      if (logBufferRef.current.length > 0) {
        const remaining = logBufferRef.current.splice(0, logBufferRef.current.length);
        setLogs((prev) => [...prev.slice(-450), ...remaining]);
      }
      unlistenStdout.then((f) => f());
      unlistenStderr.then((f) => f());
      unlistenExit.then((f) => f());
    };
  }, []);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [logs]);

  return (
    <main className="container">
      <h1>Pyre IDE - Python Engine Bridge</h1>

      <div className="row">
        <a href="https://vite.dev" target="_blank">
          <img src="/vite.svg" className="logo vite" alt="Vite logo" />
        </a>
        <a href="https://tauri.app" target="_blank">
          <img src="/tauri.svg" className="logo tauri" alt="Tauri logo" />
        </a>
        <a href="https://react.dev" target="_blank">
          <img src={reactLogo} className="logo react" alt="React logo" />
        </a>
      </div>

      <div style={{ marginTop: "20px", textAlign: "left" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "12px" }}>
          <label>
            <strong>Python Path:</strong>{" "}
            <input
              type="text"
              value={pythonPath}
              onChange={(e) => setPythonPath(e.target.value)}
              style={{ width: "360px", marginLeft: "8px" }}
            />
          </label>
          <label>
            <strong>Script Path:</strong>{" "}
            <input
              type="text"
              value={scriptPath}
              onChange={(e) => setScriptPath(e.target.value)}
              style={{ width: "360px", marginLeft: "14px" }}
            />
          </label>
        </div>

        <div style={{ marginBottom: "15px", display: "flex", gap: "10px", alignItems: "center" }}>
          <button onClick={runTestScript} disabled={activePid !== null}>
            {activePid !== null ? `Running (PID ${activePid})` : "Run Python Script"}
          </button>
          <button onClick={stopRunningScript} disabled={activePid === null}>
            Stop Script
          </button>
          <button onClick={fetchInterpreters}>
            Re-scan Interpreters
          </button>
          <button onClick={() => setLogs([])}>
            Clear Logs
          </button>
        </div>

        <h3>Live Script Output:</h3>
        <div
          style={{
            background: "#1e1e1e",
            color: "#00ffcc",
            padding: "10px",
            borderRadius: "5px",
            height: "180px",
            overflowY: "auto",
            fontFamily: "monospace",
          }}
        >
          {logs.length === 0 ? (
            <p style={{ color: "#888" }}>No output yet. Click &apos;Run Python Script&apos;.</p>
          ) : (
            logs.map((log, idx) => (
              <div
                key={idx}
                style={{
                  color: log.startsWith("[STDERR]")
                    ? "#ff6b6b"
                    : log.startsWith("[EXIT]")
                      ? "#ffd166"
                      : "#00ffcc",
                }}
              >
                {log}
              </div>
            ))
          )}
          <div ref={logsEndRef} />
        </div>

        <h3>Discovered Python Environments:</h3>
        {loading && <p>Scanning system for Python interpreters...</p>}
        {error && <p style={{ color: "red" }}>Error: {error}</p>}

        <ul>
          {interpreters.map((item, index) => (
            <li key={index}>
              <code>{typeof item === "string" ? item : JSON.stringify(item)}</code>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

export default App;