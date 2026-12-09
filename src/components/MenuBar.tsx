import React, { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";

export interface MenuEntry {
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  separator?: boolean;
  action?: () => void;
}

export interface TopMenuGroup {
  id: string;
  label: string;
  items: MenuEntry[];
}

interface MenuBarProps {
  menus: TopMenuGroup[];
  projectTitle: string;
  activePid: number | null;
  canRunActivePython: boolean;
  onRunPython: () => void;
  onStopPython: () => void;
}

export const MenuBar: React.FC<MenuBarProps> = ({
  menus,
  projectTitle,
  activePid,
  canRunActivePython,
  onRunPython,
  onStopPython,
}) => {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <header className="atom-menu-bar" ref={barRef}>
      <nav className="atom-menu-items" aria-label="Application Menu">
        {menus.map((menu) => {
          const isOpen = openMenu === menu.id;
          return (
            <div key={menu.id} className="atom-menu-item-wrap">
              <button
                type="button"
                className={`atom-menu-trigger ${isOpen ? "open" : ""}`}
                onClick={() => setOpenMenu(isOpen ? null : menu.id)}
                onMouseEnter={() => {
                  if (openMenu !== null) {
                    setOpenMenu(menu.id);
                  }
                }}
              >
                {menu.label}
              </button>
              {isOpen && (
                <div className="atom-menu-dropdown" role="menu">
                  {menu.items.map((item, idx) =>
                    item.separator ? (
                      <div key={idx} className="atom-menu-separator" />
                    ) : (
                      <button
                        key={idx}
                        type="button"
                        className="atom-menu-option"
                        disabled={item.disabled}
                        onClick={() => {
                          setOpenMenu(null);
                          item.action?.();
                        }}
                      >
                        <span>{item.label}</span>
                        {item.shortcut && (
                          <span className="atom-menu-shortcut">{item.shortcut}</span>
                        )}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="atom-menu-right-tools">
        <span className="atom-title-pill">{projectTitle}</span>
        {activePid !== null ? (
          <button
            type="button"
            className="atom-run-quick-btn running"
            onClick={onStopPython}
            title="Stop running Python process"
          >
            <Square size={10} fill="currentColor" />
            <span>Stop ({activePid})</span>
          </button>
        ) : (
          <button
            type="button"
            className="atom-run-quick-btn"
            onClick={onRunPython}
            title={
              canRunActivePython
                ? "Run active Python file (F5)"
                : "Run configured Python script (F5)"
            }
          >
            <Play size={10} fill="currentColor" />
            <span>Run Python</span>
          </button>
        )}
      </div>
    </header>
  );
};
