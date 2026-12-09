import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronDown,
  ChevronRight,
  FilePlus,
  FolderOpen,
  FolderPlus,
  RefreshCw,
} from "lucide-react";
import { FileEntry } from "../types/atom";
import { FileIcon } from "./FileIcon";

interface TreeViewProps {
  rootPath: string;
  selectedPath: string | null;
  gitStatuses: Record<string, string>;
  showHiddenFiles: boolean;
  onSelectPath: (path: string) => void;
  onOpenFile: (path: string, permanent?: boolean) => void;
  onOpenFolderPrompt: () => void;
  onRefreshGit: () => void;
  onNotify: (msg: string) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  targetPath: string;
  isDir: boolean;
  name: string;
}

type InlineEditMode =
  | { kind: "new-file"; parentDir: string }
  | { kind: "new-dir"; parentDir: string }
  | { kind: "rename"; targetPath: string; currentName: string };

function baseName(p: string): string {
  const parts = p.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || p;
}

function parentDir(p: string): string {
  const idx = p.lastIndexOf("/");
  if (idx <= 0) return "/";
  return p.slice(0, idx);
}

function joinPath(dir: string, name: string): string {
  if (dir.endsWith("/")) return `${dir}${name}`;
  return `${dir}/${name}`;
}

export const TreeView: React.FC<TreeViewProps> = ({
  rootPath,
  selectedPath,
  gitStatuses,
  showHiddenFiles,
  onSelectPath,
  onOpenFile,
  onOpenFolderPrompt,
  onRefreshGit,
  onNotify,
}) => {
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [dirChildren, setDirChildren] = useState<Record<string, FileEntry[]>>({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEditMode | null>(null);
  const [inlineValue, setInlineValue] = useState("");

  const loadDirectory = useCallback(
    async (dirPath: string) => {
      try {
        const entries = await invoke<FileEntry[]>("list_directory", { dirPath });
        setDirChildren((prev) => ({ ...prev, [dirPath]: entries }));
      } catch (err) {
        onNotify(`Failed to read directory: ${String(err)}`);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!rootPath) return;
    setExpandedDirs({ [rootPath]: true });
    setDirChildren({});
    loadDirectory(rootPath);
  }, [rootPath, loadDirectory]);

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    window.addEventListener("click", closeMenu);
    return () => window.removeEventListener("click", closeMenu);
  }, []);

  const refreshTree = useCallback(async () => {
    if (!rootPath) return;
    const openPaths = Object.keys(expandedDirs).filter((k) => expandedDirs[k]);
    await Promise.all([loadDirectory(rootPath), ...openPaths.map((p) => loadDirectory(p))]);
    onRefreshGit();
  }, [rootPath, expandedDirs, loadDirectory, onRefreshGit]);

  const toggleDir = async (dirPath: string) => {
    const nextOpen = !expandedDirs[dirPath];
    setExpandedDirs((prev) => ({ ...prev, [dirPath]: nextOpen }));
    if (nextOpen && !dirChildren[dirPath]) {
      await loadDirectory(dirPath);
    }
  };

  const getTargetDirectoryForCreate = (): string => {
    if (!selectedPath) return rootPath;
    if (selectedPath === rootPath) return rootPath;
    if (expandedDirs[selectedPath] !== undefined || dirChildren[selectedPath] !== undefined) {
      return selectedPath;
    }
    // Check if selectedPath is a directory in cached entries
    for (const entries of Object.values(dirChildren)) {
      const found = entries.find((e) => e.path === selectedPath);
      if (found) {
        return found.is_dir ? found.path : parentDir(found.path);
      }
    }
    return rootPath;
  };

  const startNewFile = async (dir?: string) => {
    const targetDir = dir || getTargetDirectoryForCreate();
    if (!expandedDirs[targetDir]) {
      setExpandedDirs((prev) => ({ ...prev, [targetDir]: true }));
      await loadDirectory(targetDir);
    }
    setInlineEdit({ kind: "new-file", parentDir: targetDir });
    setInlineValue("");
  };

  const startNewDir = async (dir?: string) => {
    const targetDir = dir || getTargetDirectoryForCreate();
    if (!expandedDirs[targetDir]) {
      setExpandedDirs((prev) => ({ ...prev, [targetDir]: true }));
      await loadDirectory(targetDir);
    }
    setInlineEdit({ kind: "new-dir", parentDir: targetDir });
    setInlineValue("");
  };

  const submitInlineEdit = async () => {
    if (!inlineEdit) return;
    const trimmed = inlineValue.trim();
    if (!trimmed) {
      setInlineEdit(null);
      return;
    }

    try {
      if (inlineEdit.kind === "new-file" || inlineEdit.kind === "new-dir") {
        const targetPath = joinPath(inlineEdit.parentDir, trimmed);
        const isDir = inlineEdit.kind === "new-dir";
        await invoke("create_file_or_dir", { targetPath, isDir });
        await loadDirectory(inlineEdit.parentDir);
        onRefreshGit();
        if (!isDir) {
          onOpenFile(targetPath, true);
        }
      } else if (inlineEdit.kind === "rename") {
        if (trimmed !== inlineEdit.currentName) {
          const parent = parentDir(inlineEdit.targetPath);
          const newPath = joinPath(parent, trimmed);
          await invoke("rename_path", { oldPath: inlineEdit.targetPath, newPath });
          await loadDirectory(parent);
          onRefreshGit();
        }
      }
    } catch (err) {
      onNotify(String(err));
    } finally {
      setInlineEdit(null);
    }
  };

  const handleDelete = async (targetPath: string, name: string) => {
    const ok = window.confirm(`Delete "${name}"? This cannot be undone.`);
    if (!ok) return;
    try {
      await invoke("delete_path", { targetPath });
      await loadDirectory(parentDir(targetPath));
      onRefreshGit();
      onNotify(`Deleted ${name}`);
    } catch (err) {
      onNotify(String(err));
    }
  };

  const renderInlineCreateRow = (dirPath: string, depth: number) => {
    if (
      !inlineEdit ||
      (inlineEdit.kind !== "new-file" && inlineEdit.kind !== "new-dir") ||
      inlineEdit.parentDir !== dirPath
    ) {
      return null;
    }
    return (
      <div
        className="atom-tree-row"
        style={{ paddingLeft: `${depth * 14 + 10}px` }}
      >
        <span className="atom-tree-chevron" />
        <FileIcon
          name={inlineValue || "untitled"}
          isDir={inlineEdit.kind === "new-dir"}
        />
        <input
          autoFocus
          className="atom-tree-inline-input"
          placeholder={inlineEdit.kind === "new-dir" ? "Folder name..." : "File name..."}
          value={inlineValue}
          onChange={(e) => setInlineValue(e.target.value)}
          onBlur={submitInlineEdit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submitInlineEdit();
            } else if (e.key === "Escape") {
              setInlineEdit(null);
            }
          }}
        />
      </div>
    );
  };

  const renderEntries = (dirPath: string, depth: number): React.ReactNode => {
    const entries = (dirChildren[dirPath] || []).filter(
      (entry) => showHiddenFiles || !entry.is_hidden
    );

    return (
      <>
        {renderInlineCreateRow(dirPath, depth)}
        {entries.map((entry) => {
          const isOpen = !!expandedDirs[entry.path];
          const isSelected = selectedPath === entry.path;
          const gitStatus = gitStatuses[entry.path];
          const statusClass = entry.is_ignored
            ? "status-ignored"
            : gitStatus === "modified"
              ? "status-modified"
              : gitStatus === "added"
                ? "status-added"
                : entry.is_hidden
                  ? "status-hidden"
                  : "";

          const isRenaming =
            inlineEdit?.kind === "rename" && inlineEdit.targetPath === entry.path;

          return (
            <React.Fragment key={entry.path}>
              <div
                className={`atom-tree-row ${isSelected ? "selected" : ""} ${statusClass}`}
                style={{ paddingLeft: `${depth * 14 + 10}px` }}
                onClick={() => {
                  onSelectPath(entry.path);
                  if (entry.is_dir) {
                    toggleDir(entry.path);
                  } else {
                    onOpenFile(entry.path, false);
                  }
                }}
                onDoubleClick={() => {
                  if (!entry.is_dir) {
                    onOpenFile(entry.path, true);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectPath(entry.path);
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    targetPath: entry.path,
                    isDir: entry.is_dir,
                    name: entry.name,
                  });
                }}
                title={entry.path}
              >
                <span className="atom-tree-chevron">
                  {entry.is_dir ? (
                    isOpen ? (
                      <ChevronDown size={12} />
                    ) : (
                      <ChevronRight size={12} />
                    )
                  ) : null}
                </span>
                <FileIcon name={entry.name} isDir={entry.is_dir} isOpen={isOpen} />
                {isRenaming ? (
                  <input
                    autoFocus
                    className="atom-tree-inline-input"
                    value={inlineValue}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setInlineValue(e.target.value)}
                    onBlur={submitInlineEdit}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        submitInlineEdit();
                      } else if (e.key === "Escape") {
                        setInlineEdit(null);
                      }
                    }}
                  />
                ) : (
                  <span className="atom-tree-name">{entry.name}</span>
                )}
              </div>
              {entry.is_dir && isOpen && renderEntries(entry.path, depth + 1)}
            </React.Fragment>
          );
        })}
      </>
    );
  };

  return (
    <aside className="atom-tree-view" aria-label="Project Tree View">
      <div className="atom-tree-header">
        <span>Project</span>
        <div className="atom-tree-header-actions">
          <button
            type="button"
            className="atom-icon-btn"
            title="New File"
            onClick={() => startNewFile()}
          >
            <FilePlus size={13} />
          </button>
          <button
            type="button"
            className="atom-icon-btn"
            title="New Folder"
            onClick={() => startNewDir()}
          >
            <FolderPlus size={13} />
          </button>
          <button
            type="button"
            className="atom-icon-btn"
            title="Open Folder..."
            onClick={onOpenFolderPrompt}
          >
            <FolderOpen size={13} />
          </button>
          <button
            type="button"
            className="atom-icon-btn"
            title="Refresh Tree"
            onClick={refreshTree}
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      <div className="atom-tree-scroll">
        {rootPath ? (
          <>
            <div
              className={`atom-tree-row root-row ${selectedPath === rootPath ? "selected" : ""}`}
              style={{ paddingLeft: "8px" }}
              onClick={() => {
                onSelectPath(rootPath);
                toggleDir(rootPath);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu({
                  x: e.clientX,
                  y: e.clientY,
                  targetPath: rootPath,
                  isDir: true,
                  name: baseName(rootPath),
                });
              }}
              title={rootPath}
            >
              <span className="atom-tree-chevron">
                {expandedDirs[rootPath] ? (
                  <ChevronDown size={12} />
                ) : (
                  <ChevronRight size={12} />
                )}
              </span>
              <FileIcon name={baseName(rootPath)} isDir isOpen={!!expandedDirs[rootPath]} />
              <span className="atom-tree-name">{baseName(rootPath)}</span>
            </div>
            {expandedDirs[rootPath] && renderEntries(rootPath, 1)}
          </>
        ) : (
          <div style={{ padding: "16px", textAlign: "center", color: "var(--text-color-subtle)" }}>
            <p style={{ margin: "0 0 10px 0" }}>No folder open</p>
            <button type="button" className="atom-btn single" onClick={onOpenFolderPrompt}>
              Open Project Folder
            </button>
          </div>
        )}
      </div>

      {contextMenu && (
        <div
          className="atom-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              const dir = contextMenu.isDir
                ? contextMenu.targetPath
                : parentDir(contextMenu.targetPath);
              setContextMenu(null);
              startNewFile(dir);
            }}
          >
            <span>New File</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              const dir = contextMenu.isDir
                ? contextMenu.targetPath
                : parentDir(contextMenu.targetPath);
              setContextMenu(null);
              startNewDir(dir);
            }}
          >
            <span>New Folder</span>
          </button>
          <div className="atom-menu-separator" />
          {contextMenu.targetPath !== rootPath && (
            <>
              <button
                type="button"
                className="atom-menu-option"
                onClick={() => {
                  const { targetPath, name } = contextMenu;
                  setContextMenu(null);
                  setInlineEdit({ kind: "rename", targetPath, currentName: name });
                  setInlineValue(name);
                }}
              >
                <span>Rename</span>
              </button>
              <button
                type="button"
                className="atom-menu-option"
                onClick={() => {
                  const { targetPath, name } = contextMenu;
                  setContextMenu(null);
                  handleDelete(targetPath, name);
                }}
              >
                <span>Delete</span>
              </button>
              <div className="atom-menu-separator" />
            </>
          )}
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              navigator.clipboard?.writeText(contextMenu.targetPath);
              onNotify(`Copied path: ${contextMenu.targetPath}`);
              setContextMenu(null);
            }}
          >
            <span>Copy Full Path</span>
          </button>
        </div>
      )}
    </aside>
  );
};
