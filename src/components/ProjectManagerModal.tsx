import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IdeWorkspaceState, InterpreterMetadata, RecentProjectEntry } from "../types/atom";
import { Octicon } from "./Octicon";
import { AtomSelect } from "./AtomSelect";

interface ProjectManagerModalProps {
  open: boolean;
  initialTab?: "projects" | "new";
  workspaceState: IdeWorkspaceState;
  currentRootPath: string;
  interpreters: InterpreterMetadata[];
  onOpenProject: (path: string, preferredPython?: string | null) => void;
  onOpenFolderDialog: () => void;
  onRefreshWorkspaceState: () => void;
  onNotify: (msg: string, kind?: "info" | "success" | "warning" | "error") => void;
  onClose: () => void;
}

function formatRelativeTime(unixSecs: number): string {
  if (!unixSecs) return "In PyreProjects";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSecs);
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export const ProjectManagerModal: React.FC<ProjectManagerModalProps> = ({
  open,
  initialTab = "projects",
  workspaceState,
  currentRootPath,
  interpreters,
  onOpenProject,
  onOpenFolderDialog,
  onRefreshWorkspaceState,
  onNotify,
  onClose,
}) => {
  const [tab, setTab] = useState<"projects" | "new">(initialTab);
  const [search, setSearch] = useState("");
  const [projectName, setProjectName] = useState("my-pyre-app");
  const [location, setLocation] = useState(workspaceState.projects_root || "");
  const [template, setTemplate] = useState<"script" | "package" | "empty">("script");
  const [createVenv, setCreateVenv] = useState(true);
  const [basePython, setBasePython] = useState("python3");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setLocation(workspaceState.projects_root || "");
      const sysPy = interpreters.find((i) => i.environment_type === "System");
      if (sysPy?.executable) setBasePython(sysPy.executable);
    }
  }, [open, initialTab, workspaceState.projects_root, interpreters]);

  if (!open) return null;

  const filtered = workspaceState.recent_projects.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q);
  });

  const handleCreate = async () => {
    if (!projectName.trim()) {
      onNotify("Please enter a project name.", "warning");
      return;
    }
    setCreating(true);
    try {
      const created = await invoke<RecentProjectEntry>("create_pyre_project", {
        name: projectName.trim(),
        location: location.trim() || null,
        template,
        createVenv,
        basePython: basePython.trim() || null,
      });
      onRefreshWorkspaceState();
      onNotify(`Created project "${created.name}"`, "success");
      onOpenProject(created.path, created.python_path);
      onClose();
    } catch (err) {
      onNotify(`Failed to create project: ${String(err)}`, "error");
    } finally {
      setCreating(false);
    }
  };

  const handleRemoveRecent = async (path: string) => {
    try {
      await invoke("remove_recent_project", { projectPath: path });
      onRefreshWorkspaceState();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  return (
    <div className="atom-overlay-backdrop" onClick={onClose}>
      <div
        className="atom-modal atom-projects-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Pyre Projects Manager"
      >
        <div className="atom-sdk-header">
          <div className="atom-sdk-title-group">
            <Octicon name="repo" size={18} color="var(--accent-color)" />
            <div>
              <div className="atom-sdk-title">Pyre Projects</div>
              <div className="atom-sdk-subtitle">
                Dedicated workspace: {workspaceState.projects_root || "~/PyreProjects"}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <div className="atom-btn-group">
              <button
                type="button"
                className={`atom-btn sm ${tab === "projects" ? "selected" : ""}`}
                onClick={() => setTab("projects")}
              >
                Projects ({workspaceState.recent_projects.length})
              </button>
              <button
                type="button"
                className={`atom-btn sm ${tab === "new" ? "selected" : ""}`}
                onClick={() => setTab("new")}
              >
                + New Project
              </button>
            </div>
            <button type="button" className="atom-icon-btn" title="Close" onClick={onClose}>
              <Octicon name="x" size={15} />
            </button>
          </div>
        </div>

        {tab === "projects" ? (
          <div className="atom-projects-body">
            <div className="atom-projects-toolbar">
              <input
                className="atom-input sm"
                style={{ flex: 1 }}
                placeholder="Search projects in PyreProjects & recent workspaces..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button
                type="button"
                className="atom-btn sm"
                onClick={() => {
                  onClose();
                  onOpenFolderDialog();
                }}
              >
                <Octicon name="file-directory" size={13} />
                <span>Open Folder...</span>
              </button>
              <button
                type="button"
                className="atom-btn sm primary"
                onClick={() => setTab("new")}
              >
                <Octicon name="plus" size={12} />
                <span>New Project</span>
              </button>
            </div>

            <div className="atom-projects-list">
              {filtered.length === 0 ? (
                <div style={{ padding: "28px", textAlign: "center", color: "var(--text-color-subtle)" }}>
                  No projects found yet. Create a new project in{" "}
                  <code>{workspaceState.projects_root}</code> or open an existing folder.
                </div>
              ) : (
                filtered.map((proj) => {
                  const isCurrent = proj.path === currentRootPath;
                  return (
                    <div
                      key={proj.path}
                      className={`atom-project-row ${isCurrent ? "current" : ""}`}
                      onClick={() => {
                        onOpenProject(proj.path, proj.python_path);
                        onClose();
                      }}
                    >
                      <div className="atom-project-avatar">
                        {proj.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="atom-project-name">
                          <span>{proj.name}</span>
                          {isCurrent && <span className="atom-sdk-badge ok">Open</span>}
                          {proj.has_venv && <span className="atom-sdk-badge venv">.venv</span>}
                        </div>
                        <div className="atom-select-secondary" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                          {proj.path}
                        </div>
                      </div>
                      <span className="atom-select-secondary">
                        {formatRelativeTime(proj.last_opened)}
                      </span>
                      <button
                        type="button"
                        className="atom-icon-btn"
                        title="Remove from Recent"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveRecent(proj.path);
                        }}
                      >
                        <Octicon name="x" size={12} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="atom-projects-new-form">
            <div className="atom-form-field">
              <label className="atom-control-title">Project Name</label>
              <input
                autoFocus
                className="atom-input"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="my-python-project"
              />
            </div>

            <div className="atom-form-field">
              <label className="atom-control-title">Location (Projects Root)</label>
              <div style={{ display: "flex", gap: "8px" }}>
                <input
                  className="atom-input"
                  style={{ flex: 1 }}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder={workspaceState.projects_root}
                />
                <button
                  type="button"
                  className="atom-btn"
                  onClick={async () => {
                    const picked = await invoke<string | null>("pick_folder_dialog").catch(() => null);
                    if (picked) setLocation(picked);
                  }}
                >
                  Browse...
                </button>
              </div>
              <div className="atom-control-sub">
                Will create: <code>{`${location || workspaceState.projects_root}/${projectName || "..."}`}</code>
              </div>
            </div>

            <div className="atom-form-field">
              <label className="atom-control-title">Project Template</label>
              <div className="atom-template-grid">
                {(
                  [
                    {
                      id: "script",
                      title: "Python App",
                      desc: "main.py entry script + requirements.txt + .gitignore",
                    },
                    {
                      id: "package",
                      title: "Python Package",
                      desc: "Modular package directory + pyproject.toml + main.py",
                    },
                    {
                      id: "empty",
                      title: "Empty Workspace",
                      desc: "Clean project folder with README.md & .gitignore",
                    },
                  ] as const
                ).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`atom-theme-card ${template === tpl.id ? "active" : ""}`}
                    onClick={() => setTemplate(tpl.id)}
                  >
                    <div className="atom-control-title" style={{ fontSize: "12px" }}>
                      {tpl.title}
                    </div>
                    <div className="atom-control-sub" style={{ fontSize: "11px" }}>
                      {tpl.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="atom-control-row" style={{ paddingTop: "4px" }}>
              <label className="atom-input-label">
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={createVenv}
                  onChange={(e) => setCreateVenv(e.target.checked)}
                />
                <span>Create dedicated virtual environment (<code>.venv</code>)</span>
              </label>

              {createVenv && (
                <AtomSelect
                  size="sm"
                  ariaLabel="Base Python for virtual environment"
                  value={basePython}
                  onChange={(val) => setBasePython(String(val))}
                  options={[
                    { value: "python3", label: "python3 (Default)" },
                    ...interpreters
                      .filter((i) => !i.is_project_local)
                      .map((i) => ({
                        value: i.executable,
                        label: `Python ${i.version} (${i.executable})`,
                      })),
                  ]}
                />
              )}
            </div>

            <div className="atom-projects-footer">
              <button type="button" className="atom-btn" onClick={() => setTab("projects")}>
                Back
              </button>
              <button
                type="button"
                className="atom-btn primary"
                disabled={creating || !projectName.trim()}
                onClick={handleCreate}
              >
                {creating ? "Creating Project..." : "Create Project"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
