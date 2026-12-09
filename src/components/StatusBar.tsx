import React from "react";
import { Cpu, GitBranch, PanelBottom, PanelLeft, Play, Square } from "lucide-react";
import { CursorState, EditorTab, GitRepoInfo } from "../types/atom";

interface StatusBarProps {
  activeTab: EditorTab | null;
  cursor: CursorState;
  gitInfo: GitRepoInfo;
  treeOpen: boolean;
  bottomOpen: boolean;
  pythonPath: string;
  activePid: number | null;
  notification: string | null;
  onToggleTree: () => void;
  onToggleBottom: () => void;
  onOpenGrammarSelector: () => void;
  onOpenEnvironments: () => void;
  onToggleLineEnding: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  activeTab,
  cursor,
  gitInfo,
  treeOpen,
  bottomOpen,
  pythonPath,
  activePid,
  notification,
  onToggleTree,
  onToggleBottom,
  onOpenGrammarSelector,
  onOpenEnvironments,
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
          <PanelLeft size={12} color={treeOpen ? "var(--accent-color)" : undefined} />
        </button>

        <button
          type="button"
          className="atom-status-item clickable"
          title="Toggle Bottom Dock (Ctrl+`)"
          onClick={onToggleBottom}
        >
          <PanelBottom size={12} color={bottomOpen ? "var(--accent-color)" : undefined} />
        </button>

        {activeTab && (activeTab.kind === "file" || activeTab.kind === "untitled") && (
          <span className="atom-status-item">
            {cursor.line}:{cursor.col}
            {cursor.selectionChars > 0
              ? ` (${cursor.selectionLines}L, ${cursor.selectionChars}C selected)`
              : ""}
          </span>
        )}

        {notification && (
          <span
            className="atom-status-item"
            style={{ color: "var(--status-info)", maxWidth: "340px", overflow: "hidden", textOverflow: "ellipsis" }}
          >
            {notification}
          </span>
        )}
      </div>

      <div className="atom-status-right">
        <button
          type="button"
          className="atom-status-item clickable"
          title={`Active Python: ${pythonPath}`}
          onClick={onOpenEnvironments}
        >
          {activePid !== null ? (
            <Square size={10} color="#e06c75" fill="#e06c75" />
          ) : (
            <Play size={10} color="#73c991" />
          )}
          <Cpu size={12} />
          <span>{activePid !== null ? `Running (${activePid})` : pythonLabel}</span>
        </button>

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
            <GitBranch size={12} />
            <span>{gitInfo.branch}</span>
            {gitInfo.changed_count > 0 && (
              <span className="atom-status-dirty">+{gitInfo.changed_count}</span>
            )}
          </span>
        )}
      </div>
    </footer>
  );
};
