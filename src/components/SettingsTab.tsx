import React, { useState } from "react";
import { Cpu, Keyboard, Palette, Settings, Sliders } from "lucide-react";
import { EditorSettings, InterpreterMetadata, UiTheme } from "../types/atom";

interface SettingsTabProps {
  settings: EditorSettings;
  interpreters: InterpreterMetadata[];
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onRescanInterpreters: () => void;
}

type SettingsSection = "core" | "editor" | "themes" | "keybindings" | "python";

const KEYBINDINGS = [
  { key: "Ctrl+Shift+P", command: "command-palette:toggle", desc: "Open Command Palette" },
  { key: "Ctrl+P", command: "fuzzy-finder:toggle-file-finder", desc: "Find file in project" },
  { key: "Ctrl+\\", command: "tree-view:toggle", desc: "Toggle Tree View sidebar" },
  { key: "Ctrl+`", command: "bottom-dock:toggle", desc: "Toggle Bottom Python & Search Dock" },
  { key: "Ctrl+S", command: "core:save", desc: "Save active buffer" },
  { key: "Ctrl+N", command: "application:new-file", desc: "Open new untitled tab" },
  { key: "Ctrl+W", command: "core:close", desc: "Close active tab" },
  { key: "Ctrl+F", command: "find-and-replace:show", desc: "Find in current file" },
  { key: "Ctrl+H", command: "find-and-replace:show-replace", desc: "Find & replace in current file" },
  { key: "Ctrl+Shift+F", command: "project-find:show", desc: "Search across project files" },
  { key: "Ctrl+Shift+L", command: "grammar-selector:show", desc: "Change buffer syntax grammar" },
  { key: "Ctrl+,", command: "settings-view:open", desc: "Open Atom Settings" },
  { key: "F5", command: "pyre-python:run-script", desc: "Run active or configured Python script" },
];

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settings,
  interpreters,
  onUpdateSettings,
  onRescanInterpreters,
}) => {
  const [section, setSection] = useState<SettingsSection>("core");

  return (
    <div className="atom-settings-view">
      <nav className="atom-settings-sidebar" aria-label="Settings Categories">
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "core" ? "active" : ""}`}
          onClick={() => setSection("core")}
        >
          <Settings size={15} />
          <span>Core</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "editor" ? "active" : ""}`}
          onClick={() => setSection("editor")}
        >
          <Sliders size={15} />
          <span>Editor</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "themes" ? "active" : ""}`}
          onClick={() => setSection("themes")}
        >
          <Palette size={15} />
          <span>Themes</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "keybindings" ? "active" : ""}`}
          onClick={() => setSection("keybindings")}
        >
          <Keyboard size={15} />
          <span>Keybindings</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "python" ? "active" : ""}`}
          onClick={() => setSection("python")}
        >
          <Cpu size={15} />
          <span>Python Engine</span>
        </button>
      </nav>

      <div className="atom-settings-content">
        {section === "core" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">Core Settings</h1>
            <p className="atom-settings-desc">
              General workspace and file-browser behavior for Pyre IDE (Atom UI).
            </p>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Hidden Files in Tree View</div>
                  <div className="atom-control-sub">
                    Display dotfiles such as .gitignore and .vscode in the project tree.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showHiddenFiles}
                  onChange={(e) => onUpdateSettings({ showHiddenFiles: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Welcome Guide on Startup</div>
                  <div className="atom-control-sub">
                    Open the Atom Welcome tab when launching a workspace.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showWelcomeOnStart}
                  onChange={(e) =>
                    onUpdateSettings({ showWelcomeOnStart: e.target.checked })
                  }
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Auto Save on Focus Change</div>
                  <div className="atom-control-sub">
                    Automatically write modified files back to disk when saving manually is skipped.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoSave}
                  onChange={(e) => onUpdateSettings({ autoSave: e.target.checked })}
                />
              </div>
            </div>
          </div>
        )}

        {section === "editor" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">Editor Settings</h1>
            <p className="atom-settings-desc">
              Configure typography, indentation, wrapping, and gutter visibility.
            </p>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Font Family</div>
                  <div className="atom-control-sub">Monospace font stack for code buffers.</div>
                </div>
                <input
                  type="text"
                  className="atom-input"
                  style={{ width: "260px" }}
                  value={settings.fontFamily}
                  onChange={(e) => onUpdateSettings({ fontFamily: e.target.value })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Font Size (px)</div>
                  <div className="atom-control-sub">Height in pixels of editor text.</div>
                </div>
                <input
                  type="number"
                  min={10}
                  max={28}
                  className="atom-input"
                  style={{ width: "80px" }}
                  value={settings.fontSize}
                  onChange={(e) =>
                    onUpdateSettings({ fontSize: Math.max(10, Number(e.target.value) || 14) })
                  }
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Line Height</div>
                  <div className="atom-control-sub">Multiplier for editor line spacing.</div>
                </div>
                <input
                  type="number"
                  step={0.1}
                  min={1.1}
                  max={2.2}
                  className="atom-input"
                  style={{ width: "80px" }}
                  value={settings.lineHeight}
                  onChange={(e) =>
                    onUpdateSettings({ lineHeight: Math.max(1.1, Number(e.target.value) || 1.5) })
                  }
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Tab Length</div>
                  <div className="atom-control-sub">Number of spaces used per indentation level.</div>
                </div>
                <select
                  className="atom-select"
                  value={settings.tabLength}
                  onChange={(e) => onUpdateSettings({ tabLength: Number(e.target.value) })}
                >
                  <option value={2}>2 spaces</option>
                  <option value={4}>4 spaces</option>
                  <option value={8}>8 spaces</option>
                </select>
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Soft Wrap</div>
                  <div className="atom-control-sub">
                    Wrap lines that exceed the width of the editor viewport.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.softWrap}
                  onChange={(e) => onUpdateSettings({ softWrap: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Line Numbers</div>
                  <div className="atom-control-sub">Render line numbers in the left gutter.</div>
                </div>
                <input
                  type="checkbox"
                  className="atom-checkbox"
                  checked={settings.showLineNumbers}
                  onChange={(e) => onUpdateSettings({ showLineNumbers: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Indent Guides</div>
                  <div className="atom-control-sub">Render subtle vertical Atom indentation guide lines.</div>
                </div>
                <input
                  type="checkbox"
                  className="atom-checkbox"
                  checked={settings.showIndentGuide}
                  onChange={(e) => onUpdateSettings({ showIndentGuide: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Invisibles</div>
                  <div className="atom-control-sub">Highlight special control characters.</div>
                </div>
                <input
                  type="checkbox"
                  className="atom-checkbox"
                  checked={settings.showInvisibles}
                  onChange={(e) => onUpdateSettings({ showInvisibles: e.target.checked })}
                />
              </div>
            </div>
          </div>
        )}

        {section === "themes" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">Themes</h1>
            <p className="atom-settings-desc">
              Select an iconic Atom UI &amp; Syntax theme preset.
            </p>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">UI &amp; Syntax Theme</div>
                  <div className="atom-control-sub">
                    One Dark is Atom&apos;s classic default theme.
                  </div>
                </div>
                <select
                  className="atom-select"
                  value={settings.uiTheme}
                  onChange={(e) =>
                    onUpdateSettings({ uiTheme: e.target.value as UiTheme })
                  }
                >
                  <option value="one-dark">One Dark (Classic Atom)</option>
                  <option value="atom-dark">Atom Dark (Original)</option>
                  <option value="one-light">One Light</option>
                </select>
              </div>

              <div className="atom-theme-grid" role="radiogroup" aria-label="Atom Theme Presets">
                {(
                  [
                    {
                      id: "one-dark" as UiTheme,
                      name: "One Dark",
                      sub: "Classic Atom UI",
                      bg: "#282c34",
                      fg: "#abb2bf",
                      kw: "#c678dd",
                      fn: "#61afef",
                      str: "#98c379",
                      accent: "#528bff",
                    },
                    {
                      id: "atom-dark" as UiTheme,
                      name: "Atom Dark",
                      sub: "Original Dark",
                      bg: "#1d1f21",
                      fg: "#c5c8c6",
                      kw: "#b294bb",
                      fn: "#81a2be",
                      str: "#b5bd68",
                      accent: "#528bff",
                    },
                    {
                      id: "one-light" as UiTheme,
                      name: "One Light",
                      sub: "Crisp Daylight",
                      bg: "#fafafa",
                      fg: "#383a42",
                      kw: "#a626a4",
                      fn: "#4078f2",
                      str: "#50a14f",
                      accent: "#526fff",
                    },
                  ] as const
                ).map((preset) => {
                  const isActive = settings.uiTheme === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      className={`atom-theme-card ${isActive ? "active" : ""}`}
                      onClick={() => onUpdateSettings({ uiTheme: preset.id })}
                    >
                      <div
                        className="atom-theme-preview"
                        style={{ background: preset.bg, color: preset.fg }}
                      >
                        <div>
                          <span style={{ color: preset.kw }}>import</span>{" "}
                          <span>numpy</span>{" "}
                          <span style={{ color: preset.kw }}>as</span>{" "}
                          <span>np</span>
                        </div>
                        <div>
                          <span>np.</span>
                          <span style={{ color: preset.fn }}>abs</span>
                          <span>(</span>
                          <span style={{ color: preset.str }}>&quot;ok&quot;</span>
                          <span>)</span>
                        </div>
                      </div>
                      <div className="atom-theme-card-meta">
                        <div>
                          <div className="atom-control-title" style={{ fontSize: "12px" }}>
                            {preset.name}
                          </div>
                          <div className="atom-control-sub" style={{ fontSize: "11px" }}>
                            {preset.sub}
                          </div>
                        </div>
                        <div className="atom-theme-swatches" aria-hidden="true">
                          <span className="atom-theme-swatch" style={{ background: preset.accent }} />
                          <span className="atom-theme-swatch" style={{ background: preset.kw }} />
                          <span className="atom-theme-swatch" style={{ background: preset.str }} />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {section === "keybindings" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">Keybindings</h1>
            <p className="atom-settings-desc">
              Active Atom keyboard shortcuts available across the workspace.
            </p>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid var(--pane-border)",
                    color: "var(--text-color-subtle)",
                    textAlign: "left",
                  }}
                >
                  <th style={{ padding: "8px 6px" }}>Keystroke</th>
                  <th style={{ padding: "8px 6px" }}>Command</th>
                  <th style={{ padding: "8px 6px" }}>Description</th>
                </tr>
              </thead>
              <tbody>
                {KEYBINDINGS.map((kb) => (
                  <tr
                    key={kb.command}
                    style={{ borderBottom: "1px solid var(--pane-border)" }}
                  >
                    <td style={{ padding: "8px 6px" }}>
                      <span className="atom-kbd">{kb.key}</span>
                    </td>
                    <td
                      style={{
                        padding: "8px 6px",
                        fontFamily: "var(--atom-mono-font)",
                        color: "var(--accent-color)",
                      }}
                    >
                      {kb.command}
                    </td>
                    <td style={{ padding: "8px 6px" }}>{kb.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === "python" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">Pyre Python Engine</h1>
            <p className="atom-settings-desc">
              Rust-backed Python interpreter scanner and process supervisor.
            </p>
            <div style={{ marginBottom: "14px" }}>
              <button type="button" className="atom-btn primary" onClick={onRescanInterpreters}>
                Re-scan System Interpreters
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {interpreters.length === 0 ? (
                <div style={{ color: "var(--text-color-subtle)" }}>
                  No Python interpreters discovered yet.
                </div>
              ) : (
                interpreters.map((interp, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: "10px 12px",
                      background: "var(--tool-panel-bg)",
                      border: "1px solid var(--pane-border)",
                      borderRadius: "4px",
                      fontFamily: "var(--atom-mono-font)",
                      fontSize: "12px",
                    }}
                  >
                    <div style={{ color: "var(--text-color-highlight)" }}>
                      {interp.executable || interp.path || "Unknown executable"}
                    </div>
                    <div style={{ color: "var(--text-color-subtle)", marginTop: "4px" }}>
                      Version: {interp.version || "N/A"} | Type:{" "}
                      {interp.environment_type || "System"}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
