import React, { useEffect, useState } from "react";
import {
  EditorSettings,
  InterpreterMetadata,
  TabClosePosition,
  TabSizingMode,
  UiDensity,
  UiTheme,
} from "../types/atom";
import { Octicon } from "./Octicon";

export type SettingsSection = "core" | "editor" | "themes" | "keybindings" | "python";

interface SettingsTabProps {
  settings: EditorSettings;
  interpreters: InterpreterMetadata[];
  initialSection?: SettingsSection;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onResetSettings: () => void;
  onRescanInterpreters: () => void;
}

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
  initialSection = "core",
  onUpdateSettings,
  onResetSettings,
  onRescanInterpreters,
}) => {
  const [section, setSection] = useState<SettingsSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  return (
    <div className="atom-settings-view">
      <nav className="atom-settings-sidebar" aria-label="Settings Categories">
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "core" ? "active" : ""}`}
          onClick={() => setSection("core")}
        >
          <Octicon name="settings" size={16} />
          <span>Core</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "editor" ? "active" : ""}`}
          onClick={() => setSection("editor")}
        >
          <Octicon name="code" size={16} />
          <span>Editor</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "themes" ? "active" : ""}`}
          onClick={() => setSection("themes")}
        >
          <Octicon name="paintcan" size={16} />
          <span>Themes &amp; Layout</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "keybindings" ? "active" : ""}`}
          onClick={() => setSection("keybindings")}
        >
          <Octicon name="keyboard" size={16} />
          <span>Keybindings</span>
        </button>
        <button
          type="button"
          className={`atom-settings-nav-item ${section === "python" ? "active" : ""}`}
          onClick={() => setSection("python")}
        >
          <Octicon name="terminal" size={16} />
          <span>Python &amp; Intel</span>
        </button>

        <div style={{ marginTop: "auto", padding: "14px 18px" }}>
          <button
            type="button"
            className="atom-btn single"
            style={{ width: "100%" }}
            onClick={onResetSettings}
          >
            Reset Defaults
          </button>
        </div>
      </nav>

      <div className="atom-settings-content">
        {section === "core" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">
              <Octicon name="settings" size={20} color="var(--text-color-subtle)" />
              <span>Core Settings</span>
            </h1>
            <p className="atom-settings-desc">
              These are Atom&apos;s core settings which affect workspace behavior, autosave, and
              file browsing.
            </p>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Auto Save</div>
                  <div className="atom-control-sub">
                    Automatically save modified files when switching tabs, blurring the editor, or
                    after an idle delay.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.autoSave}
                  onChange={(e) => onUpdateSettings({ autoSave: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Auto Save Trigger Timing</div>
                  <div className="atom-control-sub">
                    Choose whether Auto Save runs immediately on blur/tab switch or also after typing
                    pauses.
                  </div>
                </div>
                <select
                  className="atom-select"
                  disabled={!settings.autoSave}
                  value={settings.autoSaveDelayMs}
                  onChange={(e) => onUpdateSettings({ autoSaveDelayMs: Number(e.target.value) })}
                >
                  <option value={0}>On Focus / Tab Change</option>
                  <option value={800}>After 800ms Idle</option>
                  <option value={2000}>After 2s Idle</option>
                </select>
              </div>
            </div>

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
                  className="atom-input-checkbox"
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
                  className="atom-input-checkbox"
                  checked={settings.showWelcomeOnStart}
                  onChange={(e) =>
                    onUpdateSettings({ showWelcomeOnStart: e.target.checked })
                  }
                />
              </div>
            </div>
          </div>
        )}

        {section === "editor" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">
              <Octicon name="code" size={20} color="var(--text-color-subtle)" />
              <span>Editor Settings</span>
            </h1>
            <p className="atom-settings-desc">
              Configure typography, indentation, wrap guides, scrolling, and buffer display.
            </p>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Font Family</div>
                  <div className="atom-control-sub">The name of the font family used for editor text.</div>
                </div>
                <input
                  type="text"
                  className="atom-input"
                  style={{ width: "280px" }}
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
                  style={{ width: "84px" }}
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
                  <div className="atom-control-sub">Height of editor lines, as a multiplier of font size.</div>
                </div>
                <input
                  type="number"
                  step={0.1}
                  min={1.1}
                  max={2.2}
                  className="atom-input"
                  style={{ width: "84px" }}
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
                  <div className="atom-control-title">Font Ligatures</div>
                  <div className="atom-control-sub">
                    Enable contextual coding ligatures (such as -&gt;, !=, ===) when supported by the
                    font.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.fontLigatures}
                  onChange={(e) => onUpdateSettings({ fontLigatures: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Tab Length</div>
                  <div className="atom-control-sub">Number of spaces used to represent a tab.</div>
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
                  <div className="atom-control-title">Show Wrap Guide</div>
                  <div className="atom-control-sub">
                    Render Atom&apos;s vertical wrap-guide line at the preferred line length.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.showWrapGuide}
                  onChange={(e) => onUpdateSettings({ showWrapGuide: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Preferred Line Length</div>
                  <div className="atom-control-sub">
                    Column position of the vertical wrap guide (PEP 8 uses 79/80 or 100).
                  </div>
                </div>
                <select
                  className="atom-select"
                  value={settings.preferredLineLength}
                  onChange={(e) =>
                    onUpdateSettings({ preferredLineLength: Number(e.target.value) })
                  }
                >
                  <option value={80}>80 columns</option>
                  <option value={100}>100 columns</option>
                  <option value={120}>120 columns</option>
                </select>
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Soft Wrap</div>
                  <div className="atom-control-sub">
                    Wraps lines that exceed the width of the window.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.softWrap}
                  onChange={(e) => onUpdateSettings({ softWrap: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Scroll Past End</div>
                  <div className="atom-control-sub">
                    Allow the editor to be scrolled past the end of the last line.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.scrollPastEnd}
                  onChange={(e) => onUpdateSettings({ scrollPastEnd: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Line Numbers</div>
                  <div className="atom-control-sub">Show line numbers in the editor&apos;s gutter.</div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.showLineNumbers}
                  onChange={(e) => onUpdateSettings({ showLineNumbers: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Indent Guide</div>
                  <div className="atom-control-sub">Show indentation indicators in the editor.</div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.showIndentGuide}
                  onChange={(e) => onUpdateSettings({ showIndentGuide: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Show Invisibles</div>
                  <div className="atom-control-sub">Render placeholders for invisible characters.</div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.showInvisibles}
                  onChange={(e) => onUpdateSettings({ showInvisibles: e.target.checked })}
                />
              </div>
            </div>
          </div>
        )}

        {section === "themes" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">
              <Octicon name="paintcan" size={20} color="var(--text-color-subtle)" />
              <span>Themes &amp; UI Layout</span>
            </h1>
            <p className="atom-settings-desc">
              Select an iconic Atom UI &amp; Syntax theme and customize One Dark UI chrome geometry.
            </p>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">UI &amp; Syntax Theme</div>
                  <div className="atom-control-sub">
                    One Dark is Atom&apos;s iconic default; Atom Dark &amp; Atom Light feature
                    classic angled tabs.
                  </div>
                </div>
                <select
                  className="atom-select"
                  value={settings.uiTheme}
                  onChange={(e) =>
                    onUpdateSettings({ uiTheme: e.target.value as UiTheme })
                  }
                >
                  <option value="one-dark">One Dark</option>
                  <option value="atom-dark">Atom Dark</option>
                  <option value="one-light">One Light</option>
                  <option value="atom-light">Atom Light</option>
                </select>
              </div>

              <div className="atom-theme-grid" role="radiogroup" aria-label="Atom Theme Presets">
                {(
                  [
                    {
                      id: "one-dark" as UiTheme,
                      name: "One Dark",
                      sub: "one-dark-ui + syntax",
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
                      sub: "atom-dark-ui + syntax",
                      bg: "#1d1f21",
                      fg: "#c5c8c6",
                      kw: "#96cbfe",
                      fn: "#ffd2a7",
                      str: "#a8ff60",
                      accent: "#4182c4",
                    },
                    {
                      id: "one-light" as UiTheme,
                      name: "One Light",
                      sub: "one-light-ui + syntax",
                      bg: "#fafafa",
                      fg: "#383a42",
                      kw: "#a626a4",
                      fn: "#4078f2",
                      str: "#50a14f",
                      accent: "#526fff",
                    },
                    {
                      id: "atom-light" as UiTheme,
                      name: "Atom Light",
                      sub: "atom-light-ui + syntax",
                      bg: "#ffffff",
                      fg: "#555555",
                      kw: "#222222",
                      fn: "#990000",
                      str: "#718c00",
                      accent: "#6aa5e9",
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

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">UI Layout Density</div>
                  <div className="atom-control-sub">
                    Adjusts chrome font sizing and tree row breathing room (Compact / Default / Spacious).
                  </div>
                </div>
                <select
                  className="atom-select"
                  value={settings.uiDensity}
                  onChange={(e) => onUpdateSettings({ uiDensity: e.target.value as UiDensity })}
                >
                  <option value="compact">Compact</option>
                  <option value="default">Auto / Default</option>
                  <option value="spacious">Spacious</option>
                </select>
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Tab Sizing</div>
                  <div className="atom-control-sub">
                    Ported from Atom One Dark UI config: Even fills equally, Minimum fits titles, Maximum fills full bar.
                  </div>
                </div>
                <select
                  className="atom-select"
                  value={settings.tabSizing}
                  onChange={(e) => onUpdateSettings({ tabSizing: e.target.value as TabSizingMode })}
                >
                  <option value="even">Even</option>
                  <option value="minimum">Minimum (Auto-fit)</option>
                  <option value="maximum">Maximum (Full width)</option>
                </select>
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Tab Close Button Position</div>
                  <div className="atom-control-sub">
                    Place the tab close / modified dot icon on the right or left side of tabs.
                  </div>
                </div>
                <select
                  className="atom-select"
                  value={settings.tabCloseButton}
                  onChange={(e) =>
                    onUpdateSettings({ tabCloseButton: e.target.value as TabClosePosition })
                  }
                >
                  <option value="right">Right</option>
                  <option value="left">Left</option>
                </select>
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Hide Dock Toggle Buttons</div>
                  <div className="atom-control-sub">
                    Hide the semi-circle edge toggle buttons when you prefer keyboard shortcuts or Status Bar icons.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.hideDockButtons}
                  onChange={(e) => onUpdateSettings({ hideDockButtons: e.target.checked })}
                />
              </div>
            </div>
          </div>
        )}

        {section === "keybindings" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">
              <Octicon name="keyboard" size={20} color="var(--text-color-subtle)" />
              <span>Keybindings</span>
            </h1>
            <p className="atom-settings-desc">
              Active Atom keyboard shortcuts available across the workspace.
            </p>
            <table className="atom-keybindings-table">
              <thead>
                <tr>
                  <th>Keystroke</th>
                  <th>Command</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {KEYBINDINGS.map((kb) => (
                  <tr key={kb.command}>
                    <td>
                      <span className="atom-key-binding">{kb.key}</span>
                    </td>
                    <td className="atom-keybinding-cmd">{kb.command}</td>
                    <td>{kb.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === "python" && (
          <div className="atom-settings-section">
            <h1 className="atom-settings-h1">
              <Octicon name="terminal" size={20} color="var(--text-color-subtle)" />
              <span>Pyre Python &amp; Language Intelligence</span>
            </h1>
            <p className="atom-settings-desc">
              Live Python compiler introspection (`pyre-lang-engine`) for runtime suggestions,
              parameter signatures, docstrings, and syntax diagnostics.
            </p>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Runtime Compiler Code Suggestions</div>
                  <div className="atom-control-sub">
                    Introspect live modules, classes, functions, and builtins using the active Python
                    interpreter.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.enableRuntimeAutocomplete}
                  onChange={(e) =>
                    onUpdateSettings({ enableRuntimeAutocomplete: e.target.checked })
                  }
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Hover Documentation &amp; Parameter Hints</div>
                  <div className="atom-control-sub">
                    Show what arguments to pass and what a function does when hovering or typing calls.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.enableHoverDocs}
                  onChange={(e) => onUpdateSettings({ enableHoverDocs: e.target.checked })}
                />
              </div>
            </div>

            <div className="atom-control-group">
              <div className="atom-control-row">
                <div>
                  <div className="atom-control-title">Live Compiler Syntax Diagnostics</div>
                  <div className="atom-control-sub">
                    Underline Python syntax and indentation errors directly from the Python compiler.
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="atom-input-checkbox"
                  checked={settings.enableSyntaxDiagnostics}
                  onChange={(e) =>
                    onUpdateSettings({ enableSyntaxDiagnostics: e.target.checked })
                  }
                />
              </div>
            </div>

            <div style={{ margin: "18px 0 14px 0" }}>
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
                    className="atom-inset-panel"
                    style={{
                      padding: "10px 12px",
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
