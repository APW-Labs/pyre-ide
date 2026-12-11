import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Octicon } from "./Octicon";
import pyreGlyph from "../assets/pyre-glyph.png";

export interface MenuEntry {
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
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

function getSafeWindow() {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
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
  const [isMaximized, setIsMaximized] = useState(false);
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

  useEffect(() => {
    const appWindow = getSafeWindow();
    if (!appWindow) return;

    let active = true;
    appWindow
      .isMaximized()
      .then((max) => {
        if (active) setIsMaximized(max);
      })
      .catch(() => {});

    const unlistenPromise = appWindow
      .onResized(async () => {
        try {
          const max = await appWindow.isMaximized();
          if (active) setIsMaximized(max);
        } catch {
          // ignore outside Tauri runtime
        }
      })
      .catch(() => null);

    return () => {
      active = false;
      unlistenPromise.then((unlisten) => unlisten?.());
    };
  }, []);

  const handleMinimize = async () => {
    setOpenMenu(null);
    try {
      await getSafeWindow()?.minimize();
    } catch {
      // ignore outside Tauri runtime
    }
  };

  const handleToggleMaximize = async () => {
    setOpenMenu(null);
    try {
      const win = getSafeWindow();
      if (!win) return;
      await win.toggleMaximize();
      setIsMaximized(await win.isMaximized());
    } catch {
      // ignore outside Tauri runtime
    }
  };

  const handleClose = async () => {
    setOpenMenu(null);
    try {
      await getSafeWindow()?.close();
    } catch {
      // ignore outside Tauri runtime
    }
  };

  return (
    <header className="atom-menu-bar" ref={barRef}>
      <div className="atom-menu-left">
        <div
          className="atom-titlebar-brand"
          data-tauri-drag-region
          title="Pyre IDE"
        >
          <span
            className="pyre-titlebar-glyph"
            aria-hidden="true"
            style={{
              WebkitMaskImage: `url(${pyreGlyph})`,
              maskImage: `url(${pyreGlyph})`,
            }}
          />
        </div>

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
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "7px",
                            }}
                          >
                            <span
                              style={{
                                width: "13px",
                                display: "inline-flex",
                                justifyContent: "center",
                              }}
                            >
                              {item.checked ? (
                                <Octicon name="check" size={12} />
                              ) : null}
                            </span>
                            <span>{item.label}</span>
                          </span>
                          {item.shortcut && (
                            <span className="atom-menu-shortcut">
                              {item.shortcut}
                            </span>
                          )}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      <div className="atom-titlebar-drag" data-tauri-drag-region>
        <span className="atom-title-pill" data-tauri-drag-region>
          {projectTitle}
        </span>
      </div>

      <div className="atom-menu-right-tools">
        {activePid !== null ? (
          <button
            type="button"
            className="atom-run-quick-btn running"
            onClick={onStopPython}
            title="Stop running Python process"
          >
            <Octicon name="stop" size={11} />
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
            <Octicon name="playback-play" size={11} />
            <span>Run Python</span>
          </button>
        )}

        <div
          className="atom-window-controls"
          role="group"
          aria-label="Window Controls"
        >
          <button
            type="button"
            className="atom-win-btn minimize"
            title="Minimize"
            aria-label="Minimize window"
            onClick={handleMinimize}
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2 6.5H10"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className="atom-win-btn maximize"
            title={isMaximized ? "Restore Down" : "Maximize"}
            aria-label={isMaximized ? "Restore window" : "Maximize window"}
            onClick={handleToggleMaximize}
          >
            {isMaximized ? (
              <svg
                width="11"
                height="11"
                viewBox="0 0 12 12"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M4 3.5V2.4C4 2.18 4.18 2 4.4 2H9.6C9.82 2 10 2.18 10 2.4V7.6C10 7.82 9.82 8 9.6 8H8.5"
                  stroke="currentColor"
                  strokeWidth="1.15"
                  strokeLinecap="round"
                />
                <rect
                  x="2"
                  y="4"
                  width="6"
                  height="6"
                  rx="0.9"
                  stroke="currentColor"
                  strokeWidth="1.15"
                />
              </svg>
            ) : (
              <svg
                width="11"
                height="11"
                viewBox="0 0 12 12"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="2.2"
                  y="2.2"
                  width="7.6"
                  height="7.6"
                  rx="1"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="atom-win-btn close"
            title="Close"
            aria-label="Close window"
            onClick={handleClose}
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2.75 2.75L9.25 9.25M9.25 2.75L2.75 9.25"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
};
