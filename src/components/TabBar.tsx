import React, { useEffect, useState } from "react";
import { Columns, Rows, X } from "lucide-react";
import { EditorTab } from "../types/atom";
import { FileIcon } from "./FileIcon";

interface TabBarProps {
  paneId: string;
  tabs: EditorTab[];
  activeTabId: string | null;
  onSelectTab: (paneId: string, tabId: string) => void;
  onMakePermanent: (tabId: string) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onCloseOtherTabs: (paneId: string, tabId: string) => void;
  onCloseAllTabs: (paneId: string) => void;
  onSplitPane: (paneId: string, direction: "horizontal" | "vertical") => void;
  onCopyPath: (path: string) => void;
}

export const TabBar: React.FC<TabBarProps> = ({
  paneId,
  tabs,
  activeTabId,
  onSelectTab,
  onMakePermanent,
  onCloseTab,
  onCloseOtherTabs,
  onCloseAllTabs,
  onSplitPane,
  onCopyPath,
}) => {
  const [menu, setMenu] = useState<{ x: number; y: number; tab: EditorTab } | null>(null);

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  return (
    <>
      <ul className="atom-tab-bar" role="tablist">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <li
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              className={`atom-tab ${isActive ? "active" : ""} ${tab.dirty ? "modified" : ""} ${
                tab.pending ? "pending" : ""
              }`}
              title={tab.path || tab.title}
              onClick={() => onSelectTab(paneId, tab.id)}
              onDoubleClick={() => {
                if (tab.pending) onMakePermanent(tab.id);
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(paneId, tab.id);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, tab });
              }}
            >
              <FileIcon name={tab.title} kind={tab.kind} size={13} />
              <span className="atom-tab-title">{tab.title}</span>
              <button
                type="button"
                className="atom-tab-close"
                aria-label={`Close ${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(paneId, tab.id);
                }}
              >
                {tab.dirty && <span className="atom-tab-modified-dot" />}
                <span className="atom-tab-x">
                  <X size={12} />
                </span>
              </button>
            </li>
          );
        })}

        <div className="atom-tab-bar-actions">
          <button
            type="button"
            className="atom-icon-btn"
            title="Split Right"
            onClick={() => onSplitPane(paneId, "horizontal")}
          >
            <Columns size={13} />
          </button>
          <button
            type="button"
            className="atom-icon-btn"
            title="Split Down"
            onClick={() => onSplitPane(paneId, "vertical")}
          >
            <Rows size={13} />
          </button>
        </div>
      </ul>

      {menu && (
        <div
          className="atom-context-menu"
          style={{ left: menu.x, top: menu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              onCloseTab(paneId, menu.tab.id);
              setMenu(null);
            }}
          >
            <span>Close</span>
            <span className="atom-menu-shortcut">Ctrl+W</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              onCloseOtherTabs(paneId, menu.tab.id);
              setMenu(null);
            }}
          >
            <span>Close Others</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              onCloseAllTabs(paneId);
              setMenu(null);
            }}
          >
            <span>Close All Tabs</span>
          </button>
          <div className="atom-menu-separator" />
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              onSplitPane(paneId, "horizontal");
              setMenu(null);
            }}
          >
            <span>Split Right</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              onSplitPane(paneId, "vertical");
              setMenu(null);
            }}
          >
            <span>Split Down</span>
          </button>
          {menu.tab.path && (
            <>
              <div className="atom-menu-separator" />
              <button
                type="button"
                className="atom-menu-option"
                onClick={() => {
                  onCopyPath(menu.tab.path!);
                  setMenu(null);
                }}
              >
                <span>Copy Full Path</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
};
