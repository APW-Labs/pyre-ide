import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FileEntry } from "../types/atom";
import { FileIcon } from "./FileIcon";
import { Octicon } from "./Octicon";

interface TreeViewProps {
  rootPath: string;
  selectedPath: string | null;
  gitStatuses: Record<string, string>;
  showHiddenFiles: boolean;
  onSelectPath: (path: string) => void;
  onOpenFile: (path: string, permanent?: boolean) => void;
  onOpenFolderPrompt: () => void;
  onRefreshGit: () => void;
  onPathMoved?: (oldPath: string, newPath: string, isDir: boolean) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "warning" | "error") => void;
  refreshSignal?: number;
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
  onPathMoved,
  onNotify,
  refreshSignal,
}) => {
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [dirChildren, setDirChildren] = useState<Record<string, FileEntry[]>>({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEditMode | null>(null);
  const [inlineValue, setInlineValue] = useState("");
  const [draggedItem, setDraggedItem] = useState<{ path: string; isDir: boolean } | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);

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

  useEffect(() => {
    if (refreshSignal) void refreshTree();
  }, [refreshSignal]);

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
          onPathMoved?.(inlineEdit.targetPath, newPath, inlineEdit.targetPath in dirChildren);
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

  const canDropInto = useCallback(
    (sourcePath: string, targetDir: string) => {
      if (!sourcePath || !targetDir) return false;
      if (sourcePath === targetDir) return false;
      if (parentDir(sourcePath) === targetDir) return false;
      const normalizedSrc = sourcePath.replace(/\/+$/, "");
      if (targetDir === normalizedSrc || targetDir.startsWith(`${normalizedSrc}/`)) {
        return false;
      }
      return true;
    },
    []
  );

  const handleDropIntoDir = useCallback(
    async (e: React.DragEvent, targetDir: string) => {
      e.preventDefault();
      e.stopPropagation();
      setDropTargetDir(null);

      let source = draggedItem;
      if (!source) {
        const raw = e.dataTransfer.getData("application/x-pyre-path");
        if (raw) {
          try {
            source = JSON.parse(raw) as { path: string; isDir: boolean };
          } catch {
            // ignore
          }
        }
      }
      setDraggedItem(null);

      if (!source || !canDropInto(source.path, targetDir)) {
        return;
      }

      const name = baseName(source.path);
      const oldParent = parentDir(source.path);
      const newPath = joinPath(targetDir, name);

      try {
        await invoke("rename_path", { oldPath: source.path, newPath });
        await Promise.all([loadDirectory(oldParent), loadDirectory(targetDir)]);
        setExpandedDirs((prev) => ({ ...prev, [targetDir]: true }));
        onSelectPath(newPath);
        onPathMoved?.(source.path, newPath, source.isDir);
        onRefreshGit();
        onNotify(`Moved ${name} to ${baseName(targetDir)}/`, "success");
      } catch (err) {
        onNotify(`Failed to move ${name}: ${String(err)}`, "error");
      }
    },
    [draggedItem, canDropInto, loadDirectory, onSelectPath, onPathMoved, onRefreshGit, onNotify]
  );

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
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
      >
        <span className="atom-tree-chevron" />
        <FileIcon
          name={inlineValue || "untitled"}
          isDir={inlineEdit.kind === "new-dir"}
          size={15}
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
          const isDropTarget = entry.is_dir && dropTargetDir === entry.path;
          const isDragging = draggedItem?.path === entry.path;

          return (
            <React.Fragment key={entry.path}>
              <div
                draggable={!isRenaming}
                className={`atom-tree-row ${isSelected ? "selected" : ""} ${statusClass} ${
                  isDropTarget ? "drag-over" : ""
                } ${isDragging ? "dragging" : ""}`}
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
                onDragStart={(e) => {
                  const payload = { path: entry.path, isDir: entry.is_dir };
                  setDraggedItem(payload);
                  e.dataTransfer.effectAllowed = "copyMove";
                  e.dataTransfer.setData("application/x-pyre-path", JSON.stringify(payload));
                  e.dataTransfer.setData("text/plain", entry.path);
                }}
                onDragEnd={() => {
                  setDraggedItem(null);
                  setDropTargetDir(null);
                }}
                onDragOver={(e) => {
                  const targetDir = entry.is_dir ? entry.path : parentDir(entry.path);
                  const srcPath = draggedItem?.path;
                  if (srcPath && canDropInto(srcPath, targetDir)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    if (dropTargetDir !== targetDir) {
                      setDropTargetDir(targetDir);
                    }
                  }
                }}
                onDragLeave={(e) => {
                  e.stopPropagation();
                  if (dropTargetDir === entry.path) {
                    setDropTargetDir(null);
                  }
                }}
                onDrop={(e) => {
                  const targetDir = entry.is_dir ? entry.path : parentDir(entry.path);
                  void handleDropIntoDir(e, targetDir);
                }}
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
                <span className={`atom-tree-chevron ${entry.is_dir && isOpen ? "open" : ""}`}>
                  {entry.is_dir ? <Octicon name="chevron-right" size={11} /> : null}
                </span>
                <FileIcon name={entry.name} isDir={entry.is_dir} isOpen={isOpen} size={15} />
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
    <aside className="atom-tree-view" tabIndex={0} aria-label="Project Tree View">
      <div
        className="atom-tree-scroll"
        onDragOver={(e) => {
          if (rootPath && draggedItem && canDropInto(draggedItem.path, rootPath)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (dropTargetDir !== rootPath) setDropTargetDir(rootPath);
          }
        }}
        onDrop={(e) => {
          if (rootPath) void handleDropIntoDir(e, rootPath);
        }}
      >
        {rootPath ? (
          <>
            <div
              className={`atom-tree-row root-row ${selectedPath === rootPath ? "selected" : ""} ${
                dropTargetDir === rootPath ? "drag-over" : ""
              }`}
              onDragOver={(e) => {
                if (draggedItem && canDropInto(draggedItem.path, rootPath)) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                  if (dropTargetDir !== rootPath) setDropTargetDir(rootPath);
                }
              }}
              onDragLeave={() => {
                if (dropTargetDir === rootPath) setDropTargetDir(null);
              }}
              onDrop={(e) => void handleDropIntoDir(e, rootPath)}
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
              <span className={`atom-tree-chevron ${expandedDirs[rootPath] ? "open" : ""}`}>
                <Octicon name="chevron-right" size={11} />
              </span>
              <FileIcon name={baseName(rootPath)} isRoot isDir isOpen={!!expandedDirs[rootPath]} size={15} />
              <span className="atom-tree-name">{baseName(rootPath)}</span>
              <div
                className="atom-tree-header-actions"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="atom-icon-btn"
                  title="New File"
                  onClick={() => startNewFile()}
                >
                  <Octicon name="file-add" size={13} />
                </button>
                <button
                  type="button"
                  className="atom-icon-btn"
                  title="New Folder"
                  onClick={() => startNewDir()}
                >
                  <Octicon name="plus" size={13} />
                </button>
                <button
                  type="button"
                  className="atom-icon-btn"
                  title="Open Folder..."
                  onClick={onOpenFolderPrompt}
                >
                  <Octicon name="file-directory" size={13} />
                </button>
                <button
                  type="button"
                  className="atom-icon-btn"
                  title="Refresh Tree"
                  onClick={refreshTree}
                >
                  <Octicon name="sync" size={13} />
                </button>
              </div>
            </div>
            {expandedDirs[rootPath] && renderEntries(rootPath, 1)}
          </>
        ) : (
          <div style={{ padding: "18px 14px", textAlign: "center", color: "var(--text-color-subtle)" }}>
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
