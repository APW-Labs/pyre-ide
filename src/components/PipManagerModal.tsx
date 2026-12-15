import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { InterpreterMetadata, PipPackageInfo, PipShowInfo } from "../types/atom";
import { Octicon } from "./Octicon";
import { AtomSelect } from "./AtomSelect";

interface PipOutputEvent {
  stream: string;
  line: string;
}

interface PipManagerModalProps {
  open: boolean;
  rootPath: string;
  pythonPath: string;
  interpreters: InterpreterMetadata[];
  onChangePythonPath: (path: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "warning" | "error") => void;
  onClose: () => void;
}

const POPULAR_PACKAGES = [
  { name: "numpy", desc: "Numerical arrays & linear algebra" },
  { name: "pandas", desc: "DataFrames & data analysis" },
  { name: "matplotlib", desc: "2D plotting & charts" },
  { name: "requests", desc: "HTTP client library" },
  { name: "fastapi", desc: "Modern async web API framework" },
  { name: "uvicorn", desc: "ASGI server for FastAPI" },
  { name: "flask", desc: "Lightweight web microframework" },
  { name: "pytest", desc: "Testing framework" },
  { name: "ruff", desc: "Fast Python linter & formatter" },
  { name: "pydantic", desc: "Data validation & settings" },
];

export const PipManagerModal: React.FC<PipManagerModalProps> = ({
  open,
  rootPath,
  pythonPath,
  interpreters,
  onChangePythonPath,
  onNotify,
  onClose,
}) => {
  const [packages, setPackages] = useState<PipPackageInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkingOutdated, setCheckingOutdated] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [installInput, setInstallInput] = useState("");
  const [selectedPkg, setSelectedPkg] = useState<string | null>(null);
  const [pkgDetails, setPkgDetails] = useState<PipShowInfo | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [pipLogs, setPipLogs] = useState<PipOutputEvent[]>([]);
  const [viewMode, setViewMode] = useState<"installed" | "catalog">("installed");
  const logsEndRef = useRef<HTMLDivElement | null>(null);

  const loadPackages = useCallback(
    async (withOutdated = false) => {
      if (!pythonPath) return;
      if (withOutdated) setCheckingOutdated(true);
      else setLoading(true);
      try {
        const list = await invoke<PipPackageInfo[]>("pip_list_packages", {
          pythonPath,
          checkOutdated: withOutdated,
        });
        setPackages(list);
      } catch (err) {
        onNotify(`pip list failed: ${String(err)}`, "error");
        setPackages([]);
      } finally {
        setLoading(false);
        setCheckingOutdated(false);
      }
    },
    [pythonPath, onNotify]
  );

  useEffect(() => {
    if (!open) return;
    loadPackages(false);
  }, [open, pythonPath, loadPackages]);

  useEffect(() => {
    if (!open) return;
    const unlisten = listen<PipOutputEvent>("pip-output", (ev) => {
      setPipLogs((prev) => [...prev.slice(-250), ev.payload]);
    });
    return () => {
      unlisten.then((u) => u());
    };
  }, [open]);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [pipLogs]);

  const inspectPackage = async (pkgName: string) => {
    setSelectedPkg(pkgName);
    setLoadingDetails(true);
    try {
      const info = await invoke<PipShowInfo>("pip_show_package", {
        pythonPath,
        packageName: pkgName,
      });
      setPkgDetails(info);
    } catch {
      setPkgDetails(null);
    } finally {
      setLoadingDetails(false);
    }
  };

  const runPip = async (
    action: "install" | "upgrade" | "uninstall" | "install-requirements",
    pkgs: string[],
    reqPath?: string
  ) => {
    setBusyAction(`${action}:${pkgs.join(",") || "requirements"}`);
    try {
      const code = await invoke<number>("pip_run_action", {
        pythonPath,
        action,
        packages: pkgs,
        requirementsPath: reqPath ?? null,
      });
      if (code === 0) {
        onNotify(`pip ${action} completed successfully`, "success");
        await loadPackages(false);
      } else {
        onNotify(`pip ${action} exited with code ${code}`, "error");
      }
    } catch (err) {
      onNotify(`pip error: ${String(err)}`, "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallInput = async () => {
    const specs = installInput
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (specs.length === 0) return;
    setInstallInput("");
    await runPip("install", specs);
  };

  const handleExportRequirements = async () => {
    if (!rootPath) return;
    const targetPath = `${rootPath}/requirements.txt`;
    try {
      const count = await invoke<number>("pip_freeze_to_file", {
        pythonPath,
        targetPath,
      });
      onNotify(`Exported ${count} packages to requirements.txt`, "success");
    } catch (err) {
      onNotify(`Export failed: ${String(err)}`, "error");
    }
  };

  const filteredPackages = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter((p) => p.name.toLowerCase().includes(q));
  }, [packages, filter]);

  const installedNames = useMemo(
    () => new Set(packages.map((p) => p.name.toLowerCase())),
    [packages]
  );

  if (!open) return null;

  return (
    <div className="atom-overlay-backdrop" onClick={onClose}>
      <div
        className="atom-modal atom-sdk-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Pip Package Manager"
      >
        <div className="atom-sdk-header">
          <div className="atom-sdk-title-group">
            <Octicon name="package" size={18} color="var(--accent-color)" />
            <div>
              <div className="atom-sdk-title">Pyre Pip Package Manager</div>
              <div className="atom-sdk-subtitle">
                Inspect, install, upgrade, and export Python dependencies per environment
              </div>
            </div>
          </div>
          <button type="button" className="atom-icon-btn" title="Close" onClick={onClose}>
            <Octicon name="x" size={15} />
          </button>
        </div>

        <div className="atom-sdk-env-bar">
          <div className="atom-sdk-env-select-wrap">
            <span className="atom-sdk-label">Environment:</span>
            <div className="atom-sdk-env-picker">
              <AtomSelect
                size="sm"
                ariaLabel="Python environment"
                value={pythonPath}
                onChange={(val) => onChangePythonPath(String(val))}
                options={
                  interpreters.length === 0
                    ? [{ value: pythonPath, label: pythonPath }]
                    : interpreters.map((interp) => ({
                        value: interp.executable,
                        label: `[${interp.environment_type}] ${interp.name} (${interp.version}) — ${interp.executable}`,
                      }))
                }
              />
            </div>
          </div>

          <div className="atom-sdk-toolbar-actions">
            <button
              type="button"
              className="atom-btn sm"
              disabled={loading || checkingOutdated}
              onClick={() => loadPackages(false)}
            >
              <Octicon name="sync" size={12} />
              <span>{loading ? "Loading..." : "Refresh"}</span>
            </button>
            <button
              type="button"
              className="atom-btn sm"
              disabled={loading || checkingOutdated}
              onClick={() => loadPackages(true)}
            >
              <Octicon name="arrow-up" size={12} />
              <span>{checkingOutdated ? "Checking..." : "Check Updates"}</span>
            </button>
            {rootPath && (
              <>
                <button
                  type="button"
                  className="atom-btn sm"
                  title="Install packages from requirements.txt"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    runPip("install-requirements", [], `${rootPath}/requirements.txt`)
                  }
                >
                  Install reqs
                </button>
                <button
                  type="button"
                  className="atom-btn sm"
                  title="Export installed packages to requirements.txt"
                  disabled={Boolean(busyAction)}
                  onClick={handleExportRequirements}
                >
                  Freeze reqs
                </button>
              </>
            )}
          </div>
        </div>

        <div className="atom-sdk-install-bar">
          <div className="atom-btn-group">
            <button
              type="button"
              className={`atom-btn sm ${viewMode === "installed" ? "selected" : ""}`}
              onClick={() => setViewMode("installed")}
            >
              Installed ({packages.length})
            </button>
            <button
              type="button"
              className={`atom-btn sm ${viewMode === "catalog" ? "selected" : ""}`}
              onClick={() => setViewMode("catalog")}
            >
              Popular PyPI Catalog
            </button>
          </div>

          <input
            className="atom-input sm"
            style={{ flex: 1 }}
            placeholder="Install package (e.g. requests, numpy==2.0.0)..."
            value={installInput}
            onChange={(e) => setInstallInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleInstallInput();
              }
            }}
          />
          <button
            type="button"
            className="atom-btn sm primary"
            disabled={Boolean(busyAction) || !installInput.trim()}
            onClick={handleInstallInput}
          >
            <Octicon name="plus" size={12} />
            <span>{busyAction?.startsWith("install:") ? "Installing..." : "Install"}</span>
          </button>
        </div>

        <div className="atom-sdk-body">
          <div className="atom-sdk-list-pane">
            {viewMode === "installed" ? (
              <>
                <div className="atom-sdk-filter-row">
                  <input
                    className="atom-input sm"
                    style={{ width: "100%" }}
                    placeholder="Filter installed packages..."
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </div>
                <div className="atom-sdk-table-scroll">
                  <table className="atom-sdk-table">
                    <thead>
                      <tr>
                        <th>Package</th>
                        <th>Version</th>
                        <th>Status</th>
                        <th style={{ textAlign: "right" }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPackages.length === 0 ? (
                        <tr>
                          <td colSpan={4} style={{ textAlign: "center", padding: "24px", color: "var(--text-color-subtle)" }}>
                            {loading ? "Querying pip list..." : "No matching packages found."}
                          </td>
                        </tr>
                      ) : (
                        filteredPackages.map((pkg) => {
                          const isSelected = selectedPkg === pkg.name;
                          const hasUpdate = Boolean(pkg.latest_version);
                          return (
                            <tr
                              key={pkg.name}
                              className={isSelected ? "selected" : ""}
                              onClick={() => inspectPackage(pkg.name)}
                            >
                              <td className="atom-sdk-pkg-name">{pkg.name}</td>
                              <td className="atom-sdk-pkg-ver">{pkg.version}</td>
                              <td>
                                {hasUpdate ? (
                                  <span className="atom-sdk-badge update">
                                    → {pkg.latest_version}
                                  </span>
                                ) : (
                                  <span className="atom-sdk-badge ok">Installed</span>
                                )}
                              </td>
                              <td style={{ textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                                <div style={{ display: "inline-flex", gap: "5px" }}>
                                  {hasUpdate && (
                                    <button
                                      type="button"
                                      className="atom-btn sm primary"
                                      disabled={Boolean(busyAction)}
                                      onClick={() => runPip("upgrade", [pkg.name])}
                                    >
                                      Update
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="atom-btn sm danger"
                                    disabled={Boolean(busyAction) || pkg.name.toLowerCase() === "pip"}
                                    onClick={() => runPip("uninstall", [pkg.name])}
                                  >
                                    Uninstall
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="atom-sdk-catalog-grid">
                {POPULAR_PACKAGES.map((item) => {
                  const isInstalled = installedNames.has(item.name.toLowerCase());
                  return (
                    <div key={item.name} className="atom-sdk-catalog-card">
                      <div>
                        <div className="atom-sdk-pkg-name">{item.name}</div>
                        <div className="atom-sdk-subtitle">{item.desc}</div>
                      </div>
                      <button
                        type="button"
                        className={`atom-btn sm ${isInstalled ? "" : "primary"}`}
                        disabled={Boolean(busyAction)}
                        onClick={() => runPip(isInstalled ? "upgrade" : "install", [item.name])}
                      >
                        {isInstalled ? "Upgrade" : "Install"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <aside className="atom-sdk-inspector">
            <div className="atom-sdk-inspector-title">Package Inspector</div>
            {!selectedPkg ? (
              <div className="atom-sdk-subtitle">
                Select an installed package to inspect its metadata, license, and dependencies.
              </div>
            ) : loadingDetails ? (
              <div className="atom-sdk-subtitle">Loading `pip show {selectedPkg}`...</div>
            ) : pkgDetails ? (
              <div className="atom-sdk-inspector-body">
                <div className="atom-sdk-pkg-name" style={{ fontSize: "14px", marginBottom: "4px" }}>
                  {pkgDetails.name} <span className="atom-sdk-pkg-ver">{pkgDetails.version}</span>
                </div>
                {pkgDetails.summary && (
                  <p className="atom-sdk-inspector-summary">{pkgDetails.summary}</p>
                )}
                <div className="atom-sdk-meta-row">
                  <span className="atom-sdk-k">Author</span>
                  <span className="atom-sdk-v">{pkgDetails.author || "—"}</span>
                </div>
                <div className="atom-sdk-meta-row">
                  <span className="atom-sdk-k">License</span>
                  <span className="atom-sdk-v">{pkgDetails.license || "—"}</span>
                </div>
                <div className="atom-sdk-meta-row">
                  <span className="atom-sdk-k">Requires</span>
                  <span className="atom-sdk-v">{pkgDetails.requires || "None"}</span>
                </div>
                <div className="atom-sdk-meta-row">
                  <span className="atom-sdk-k">Required-by</span>
                  <span className="atom-sdk-v">{pkgDetails.required_by || "None"}</span>
                </div>
                <div className="atom-sdk-meta-row">
                  <span className="atom-sdk-k">Location</span>
                  <span className="atom-sdk-v" style={{ wordBreak: "break-all" }}>
                    {pkgDetails.location || "—"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="atom-sdk-subtitle">Could not load package details.</div>
            )}
          </aside>
        </div>

        <div className="atom-sdk-console">
          <div className="atom-sdk-console-header">
            <span>Pip Output</span>
            {busyAction && <span style={{ color: "var(--accent-only-text-color)" }}>Running {busyAction}...</span>}
            <button
              type="button"
              className="atom-icon-btn"
              title="Clear Pip Output"
              onClick={() => setPipLogs([])}
            >
              <Octicon name="trashcan" size={12} />
            </button>
          </div>
          <div className="atom-sdk-console-logs">
            {pipLogs.length === 0 ? (
              <div style={{ color: "var(--text-color-subtle)" }}>
                Pip install, upgrade, and uninstall output streams here.
              </div>
            ) : (
              pipLogs.map((l, idx) => (
                <div key={idx} className={`atom-log-line ${l.stream}`}>
                  {l.line}
                </div>
              ))
            )}
            <div ref={logsEndRef} />
          </div>
        </div>
      </div>
    </div>
  );
};
