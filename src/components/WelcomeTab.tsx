import React, { useState } from "react";
import { EditorSettings } from "../types/atom";
import { Octicon } from "./Octicon";
import { SnowFall } from "./SnowFall";
import pyreIcon from "../assets/pyre-icon.png";

interface WelcomeTabProps {
  settings: EditorSettings;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onOpenFolder: () => void;
  onOpenProjects?: () => void;
  onNewFile: () => void;
  onOpenFuzzyFinder: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  onOpenThemes: () => void;
  onOpenPythonConsole: () => void;
}

/**
 * Exact Atom Wordmark + Orbital Logo SVG ported from packages/welcome/lib/welcome-view.js
 */
export const AtomWordmarkLogo: React.FC<{ className?: string }> = ({
  className = "atom-welcome-logo",
}) => (
  <svg
    className={className}
    width="330"
    height="68"
    viewBox="0 0 330 68"
    aria-label="Atom"
  >
    <g stroke="none" strokeWidth="1" fill="none" fillRule="evenodd">
      <g transform="translate(2.000000, 1.000000)">
        <g transform="translate(96.000000, 8.000000)" fill="currentColor">
          <path d="M185.498,3.399 C185.498,2.417 186.34,1.573 187.324,1.573 L187.674,1.573 C188.447,1.573 189.01,1.995 189.5,2.628 L208.676,30.862 L227.852,2.628 C228.272,1.995 228.905,1.573 229.676,1.573 L230.028,1.573 C231.01,1.573 231.854,2.417 231.854,3.399 L231.854,49.403 C231.854,50.387 231.01,51.231 230.028,51.231 C229.044,51.231 228.202,50.387 228.202,49.403 L228.202,8.246 L210.151,34.515 C209.729,35.148 209.237,35.428 208.606,35.428 C207.973,35.428 207.481,35.148 207.061,34.515 L189.01,8.246 L189.01,49.475 C189.01,50.457 188.237,51.231 187.254,51.231 C186.27,51.231 185.498,50.458 185.498,49.475 L185.498,3.399 L185.498,3.399 Z" />
          <path d="M113.086,26.507 L113.086,26.367 C113.086,12.952 122.99,0.941 137.881,0.941 C152.77,0.941 162.533,12.811 162.533,26.225 L162.533,26.367 C162.533,39.782 152.629,51.792 137.74,51.792 C122.85,51.792 113.086,39.923 113.086,26.507 M158.74,26.507 L158.74,26.367 C158.74,14.216 149.89,4.242 137.74,4.242 C125.588,4.242 116.879,14.075 116.879,26.225 L116.879,26.367 C116.879,38.518 125.729,48.491 137.881,48.491 C150.031,48.491 158.74,38.658 158.74,26.507" />
          <path d="M76.705,5.155 L60.972,5.155 C60.06,5.155 59.287,4.384 59.287,3.469 C59.287,2.556 60.059,1.783 60.972,1.783 L96.092,1.783 C97.004,1.783 97.778,2.555 97.778,3.469 C97.778,4.383 97.005,5.155 96.092,5.155 L80.358,5.155 L80.358,49.405 C80.358,50.387 79.516,51.231 78.532,51.231 C77.55,51.231 76.706,50.387 76.706,49.405 L76.706,5.155 L76.705,5.155 Z" />
          <path d="M0.291,48.562 L21.291,3.05 C21.783,1.995 22.485,1.292 23.75,1.292 L23.891,1.292 C25.155,1.292 25.858,1.995 26.348,3.05 L47.279,48.421 C47.49,48.843 47.56,49.194 47.56,49.546 C47.56,50.458 46.788,51.231 45.803,51.231 C44.961,51.231 44.329,50.599 43.978,49.826 L38.219,37.183 L9.21,37.183 L3.45,49.897 C3.099,50.739 2.538,51.231 1.694,51.231 C0.781,51.231 0.008,50.529 0.008,49.685 C0.009,49.404 0.08,48.983 0.291,48.562 L0.291,48.562 Z M36.673,33.882 L23.749,5.437 L10.755,33.882 L36.673,33.882 L36.673,33.882 Z" />
        </g>
        <g>
          <path
            d="M40.363,32.075 C40.874,34.44 39.371,36.77 37.006,37.282 C34.641,37.793 32.311,36.29 31.799,33.925 C31.289,31.56 32.791,29.23 35.156,28.718 C37.521,28.207 39.851,29.71 40.363,32.075"
            fill="currentColor"
          />
          <path
            d="M48.578,28.615 C56.851,45.587 58.558,61.581 52.288,64.778 C45.822,68.076 33.326,56.521 24.375,38.969 C15.424,21.418 13.409,4.518 19.874,1.221 C22.689,-0.216 26.648,1.166 30.959,4.629"
            stroke="currentColor"
            strokeWidth="3.08"
            strokeLinecap="round"
          />
          <path
            d="M7.64,39.45 C2.806,36.94 -0.009,33.915 0.154,30.79 C0.531,23.542 16.787,18.497 36.462,19.52 C56.137,20.544 71.781,27.249 71.404,34.497 C71.241,37.622 68.127,40.338 63.06,42.333"
            stroke="currentColor"
            strokeWidth="3.08"
            strokeLinecap="round"
          />
          <path
            d="M28.828,59.354 C23.545,63.168 18.843,64.561 15.902,62.653 C9.814,58.702 13.572,42.102 24.296,25.575 C35.02,9.048 48.649,-1.149 54.736,2.803 C57.566,4.639 58.269,9.208 57.133,15.232"
            stroke="currentColor"
            strokeWidth="3.08"
            strokeLinecap="round"
          />
        </g>
      </g>
    </g>
  </svg>
);

const isWinterSeason = (d: Date = new Date()) =>
  d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);

export const WelcomeTab: React.FC<WelcomeTabProps> = ({
  settings,
  onUpdateSettings,
  onOpenFolder,
  onOpenProjects,
  onNewFile,
  onOpenFuzzyFinder,
  onOpenCommandPalette,
  onOpenSettings,
  onOpenThemes,
  onOpenPythonConsole,
}) => {
  const winter = isWinterSeason();
  const [snowOn, setSnowOn] = useState(true);

  return (
    <div className="pyre-welcome-stage">
      <SnowFall active={winter && snowOn} />
      <div className="atom-welcome">
        <div className="atom-welcome-container">
          <header className="atom-welcome-header">
            <img className="pyre-welcome-icon" src={pyreIcon} alt="Pyre IDE" draggable={false} />
            <div className="pyre-welcome-brand">
              PYRE <span>IDE</span> <small style={{ fontSize: "10px", letterSpacing: "0.08em", opacity: 0.78 }}>1.0.0 Beta</small>
            </div>
            <h1 className="atom-welcome-title">Build your ideas in a calmer workspace</h1>
            <p className="atom-welcome-subtitle">
              Designed and developed by APW Labs · Powered by Rust, Tauri, React &amp; CodeMirror
            </p>
          </header>

          <section className="atom-welcome-panel">
            <h2 className="atom-welcome-section-title">Get to know Pyre</h2>

            <details className="atom-welcome-card" open>
              <summary className="atom-welcome-summary">
                <Octicon name="repo" size={16} className="atom-welcome-summary-icon" />
                <span>
                  Open a <span className="atom-welcome-highlight">Project</span>
                </span>
              </summary>
              <div className="atom-welcome-detail">
                <p>
                  Open individual files or a whole folder as a project. Opening a folder populates
                  the Tree View where you can browse files, create scripts, and inspect live Git
                  statuses.
                </p>
                <div className="atom-welcome-actions">
                  {onOpenProjects && (
                    <button type="button" className="atom-btn primary" onClick={onOpenProjects}>
                      Projects &amp; New Project
                    </button>
                  )}
                  <button
                    type="button"
                    className={onOpenProjects ? "atom-btn single" : "atom-btn primary"}
                    onClick={onOpenFolder}
                  >
                    Open Folder...
                  </button>
                  <button type="button" className="atom-btn single" onClick={onNewFile}>
                    New Untitled File
                  </button>
                </div>
                <p className="atom-welcome-note">
                  <strong>Next time:</strong> Press{" "}
                  <kbd className="atom-welcome-key">Ctrl+Shift+O</kbd> to open a folder or{" "}
                  <kbd className="atom-welcome-key">Ctrl+P</kbd> to fuzzy-find any file.
                </p>
              </div>
            </details>

            <details className="atom-welcome-card">
              <summary className="atom-welcome-summary">
                <Octicon name="terminal" size={16} className="atom-welcome-summary-icon" />
                <span>
                  Run &amp; Manage <span className="atom-welcome-highlight">Python</span>
                </span>
              </summary>
              <div className="atom-welcome-detail">
                <p>
                  Discover system Python &amp; virtual environments, create new <code>.venv</code>{" "}
                  workspaces, and stream live stdout/stderr inside the bottom dock.
                </p>
                <div className="atom-welcome-actions">
                  <button type="button" className="atom-btn primary" onClick={onOpenPythonConsole}>
                    Open Python Console
                  </button>
                </div>
                <p className="atom-welcome-note">
                  <strong>Shortcut:</strong> Press <kbd className="atom-welcome-key">F5</kbd> to run
                  the active Python script or <kbd className="atom-welcome-key">Ctrl+`</kbd> to
                  toggle the dock.
                </p>
              </div>
            </details>

            <details className="atom-welcome-card">
              <summary className="atom-welcome-summary">
                <Octicon name="paintcan" size={16} className="atom-welcome-summary-icon" />
                <span>
                  Choose a <span className="atom-welcome-highlight">Theme</span>
                </span>
              </summary>
              <div className="atom-welcome-detail">
                <p>
                  Pyre IDE ships with One Dark, Atom Dark, One Light, and Atom Light UI &amp; Syntax
                  themes.
                </p>
                <div className="atom-welcome-actions">
                  <button type="button" className="atom-btn primary" onClick={onOpenThemes}>
                    Open Theme Picker
                  </button>
                  <button type="button" className="atom-btn single" onClick={onOpenSettings}>
                    Open Settings
                  </button>
                </div>
              </div>
            </details>

            <details className="atom-welcome-card">
              <summary className="atom-welcome-summary">
                <Octicon name="keyboard" size={16} className="atom-welcome-summary-icon" />
                <span>
                  Learn <span className="atom-welcome-highlight">Keyboard Shortcuts</span>
                </span>
              </summary>
              <div className="atom-welcome-detail">
                <p>
                  If you only remember one keyboard shortcut make it{" "}
                  <kbd className="atom-welcome-key">Ctrl+Shift+P</kbd>. This toggles the Command
                  Palette, which lists every workspace action and shortcut.
                </p>
                <div className="atom-welcome-actions">
                  <button type="button" className="atom-btn primary" onClick={onOpenCommandPalette}>
                    Toggle Command Palette
                  </button>
                  <button type="button" className="atom-btn single" onClick={onOpenFuzzyFinder}>
                    Find File (Ctrl+P)
                  </button>
                </div>
              </div>
            </details>
          </section>

          <section className="atom-welcome-checkbox-row">
            <label className="atom-input-label">
              <input
                type="checkbox"
                className="atom-input-checkbox"
                checked={settings.showWelcomeOnStart}
                onChange={(e) => onUpdateSettings({ showWelcomeOnStart: e.target.checked })}
              />
              <span>Show Welcome Guide when opening Pyre IDE</span>
            </label>
          </section>

          <footer className="atom-welcome-footer">
            <div className="pyre-welcome-footer-brand">
              <span>APW Labs</span>
              <span className="atom-text-subtle">×</span>
              <span>Pyre IDE</span>
            </div>
            {winter && (
              <button
                type="button"
                className="pyre-chip"
                aria-pressed={snowOn}
                onClick={() => setSnowOn((s) => !s)}
                title="Toggle snowfall"
              >
                ❄ Snow {snowOn ? "on" : "off"}
              </button>
            )}
          </footer>
        </div>
      </div>
    </div>
  );
};