import React from "react";
import { CursorState, EditorTab, GitRepoInfo } from "../types/atom";
import { Octicon } from "./Octicon";

interface StatusBarProps {
  activeTab: EditorTab | null;
  cursor: CursorState;
  gitInfo: GitRepoInfo;
  treeOpen: boolean;
  bottomOpen: boolean;
  autoSave: boolean;
  pythonPath: string;
  projectName?: string;
  activePid: number | null;
  notification: string | null;
  onToggleTree: () => void;
  onToggleBottom: () => void;
  onToggleAutoSave: () => void;
  onOpenGrammarSelector: () => void;
  onOpenEnvironments: () => void;
  onOpenPipManager?: () => void;
  onOpenProjects?: () => void;
  onToggleLineEnding: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  activeTab,
  cursor,
  gitInfo,
  treeOpen,
  bottomOpen,
  autoSave,
  pythonPath,
  projectName,
  activePid,
  notification,
  onToggleTree,
  onToggleBottom,
  onToggleAutoSave,
  onOpenGrammarSelector,
  onOpenEnvironments,
  onOpenPipManager,
  onOpenProjects,
  onToggleLineEnding,
}) => {
  const pythonLabel = pythonPath.split("/").pop() || pythonPath;

  return (
    <footer className="atom-status-bar">
      <div className="atom-status-left">
        <button
          type="button"
          className="atom-status-item clickable"
          title="Toggle Tree View (Ctrl+\)"
          onClick={onToggleTree}
        >
          <Octicon
            name="list-unordered"
            size={14}
            color={treeOpen ? "var(--accent-only-text-color)" : undefined}
          />
        </button>

        <button
          type="button"
          className="atom-status-item clickable"
          title="Toggle Bottom Dock (Ctrl+`)"
          onClick={onToggleBottom}
        >
          <Octicon
            name="terminal"
            size={14}
            color={bottomOpen ? "var(--accent-only-text-color)" : undefined}
          />
        </button>

        {projectName && onOpenProjects && (
          <button
            type="button"
            className="atom-status-item clickable"
            title="Project Manager & New Project"
            onClick={onOpenProjects}
          >
            <Octicon name="repo" size={12} />
            <span>{projectName}</span>
          </button>
        )}

        {activeTab && (activeTab.kind === "file" || activeTab.kind === "untitled") && (
          <span className="atom-status-item">
            {cursor.line}:{cursor.col}
            {cursor.selectionChars > 0
              ? ` (${cursor.selectionLines}L, ${cursor.selectionChars}C selected)`
              : ""}
          </span>
        )}

        {notification && (
          <span className="atom-status-item atom-status-notification">
            {notification}
          </span>
        )}
      </div>

      <div className="atom-status-right">
        <button
          type="button"
          className={`atom-status-item clickable ${autoSave ? "atom-status-autosave-on" : ""}`}
          title="Click to toggle Auto Save"
          onClick={onToggleAutoSave}
        >
          <Octicon
            name={autoSave ? "verified" : "clock"}
            size={12}
            color={autoSave ? "var(--status-success)" : "var(--text-color-subtle)"}
          />
          <span>{autoSave ? "Auto Save: On" : "Auto Save: Off"}</span>
        </button>

        <button
          type="button"
          className="atom-status-item clickable"
          title={`Active Python: ${pythonPath}`}
          onClick={onOpenEnvironments}
        >
          {activePid !== null ? (
            <span className="atom-status-running-dot" aria-hidden="true" />
          ) : (
            <Octicon name="playback-play" size={12} color="var(--status-success)" />
          )}
          <span>{activePid !== null ? `Running (${activePid})` : pythonLabel}</span>
        </button>

        {onOpenPipManager && (
          <button
            type="button"
            className="atom-status-item clickable"
            title="Open Pip Package Manager (SDK Manager)"
            onClick={onOpenPipManager}
          >
            <Octicon name="package" size={12} />
            <span>Pip</span>
          </button>
        )}

        {projectName && onOpenProjects && (
          <button
            type="button"
            className="atom-status-item clickable"
            title="Project Manager & New Project"
            onClick={onOpenProjects}
          >
            <Octicon name="repo" size={12} />
            <span>{projectName}</span>
          </button>
        )}

        {activeTab && (activeTab.kind === "file" || activeTab.kind === "untitled") && (
          <>
            <button
              type="button"
              className="atom-status-item clickable"
              onClick={onToggleLineEnding}
              title="Line Ending"
            >
              {activeTab.lineEnding}
            </button>
            <span className="atom-status-item">UTF-8</span>
            <button
              type="button"
              className="atom-status-item clickable"
              onClick={onOpenGrammarSelector}
              title="Select Syntax Grammar (Ctrl+Shift+L)"
            >
              {activeTab.grammar}
            </button>
          </>
        )}

        {gitInfo.is_repo && gitInfo.branch && (
          <span className="atom-status-item atom-status-branch" title="Git Branch">
            <Octicon name="git-branch" size={14} />
            <span>{gitInfo.branch}</span>
            {gitInfo.changed_count > 0 && (
              <span className="atom-status-dirty">
                <Octicon name="diff-modified" size={13} />
                {gitInfo.changed_count}
              </span>
            )}
          </span>
        )}
      </div>
    </footer>
  );
};
