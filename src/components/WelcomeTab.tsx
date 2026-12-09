import React from "react";
import { EditorSettings } from "../types/atom";

interface WelcomeTabProps {
  settings: EditorSettings;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onOpenFolder: () => void;
  onNewFile: () => void;
  onOpenFuzzyFinder: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  onOpenPythonConsole: () => void;
}

export const WelcomeTab: React.FC<WelcomeTabProps> = ({
  settings,
  onUpdateSettings,
  onOpenFolder,
  onNewFile,
  onOpenFuzzyFinder,
  onOpenCommandPalette,
  onOpenSettings,
  onOpenPythonConsole,
}) => {
  return (
    <div className="atom-welcome">
      <div className="atom-welcome-container">
        <div className="atom-welcome-logo" aria-hidden="true">
          {/* Iconic Atom Orbital Logo */}
          <svg width="110" height="110" viewBox="0 0 120 120" fill="none">
            <circle cx="60" cy="60" r="8" fill="#528bff" />
            <ellipse
              cx="60"
              cy="60"
              rx="48"
              ry="19"
              transform="rotate(-30 60 60)"
              stroke="#9da5b4"
              strokeWidth="2.4"
            />
            <ellipse
              cx="60"
              cy="60"
              rx="48"
              ry="19"
              transform="rotate(30 60 60)"
              stroke="#9da5b4"
              strokeWidth="2.4"
            />
            <ellipse
              cx="60"
              cy="60"
              rx="48"
              ry="19"
              transform="rotate(90 60 60)"
              stroke="#9da5b4"
              strokeWidth="2.4"
            />
          </svg>
        </div>

        <h1 className="atom-welcome-title">Atom — Pyre IDE</h1>
        <p className="atom-welcome-subtitle">
          A hackable text editor &amp; Python workspace powered by Rust + Tauri
        </p>

        <div className="atom-welcome-grid">
          <div className="atom-welcome-card" onClick={onOpenFolder}>
            <div className="atom-welcome-card-title">
              <span>Open a Project</span>
              <span className="atom-kbd">Ctrl+Shift+O</span>
            </div>
            <div className="atom-welcome-card-desc">
              Browse files and directories in the Tree View with live Git status indicators.
            </div>
          </div>

          <div className="atom-welcome-card" onClick={onOpenFuzzyFinder}>
            <div className="atom-welcome-card-title">
              <span>Find a File</span>
              <span className="atom-kbd">Ctrl+P</span>
            </div>
            <div className="atom-welcome-card-desc">
              Instantly fuzzy-search and open any file across the active project.
            </div>
          </div>

          <div className="atom-welcome-card" onClick={onOpenCommandPalette}>
            <div className="atom-welcome-card-title">
              <span>Command Palette</span>
              <span className="atom-kbd">Ctrl+Shift+P</span>
            </div>
            <div className="atom-welcome-card-desc">
              Run editor actions, split panes, switch themes, and control Python processes.
            </div>
          </div>

          <div className="atom-welcome-card" onClick={onNewFile}>
            <div className="atom-welcome-card-title">
              <span>New Untitled File</span>
              <span className="atom-kbd">Ctrl+N</span>
            </div>
            <div className="atom-welcome-card-desc">
              Start coding immediately with Atom One Dark syntax highlighting.
            </div>
          </div>

          <div className="atom-welcome-card" onClick={onOpenSettings}>
            <div className="atom-welcome-card-title">
              <span>Customize Atom</span>
              <span className="atom-kbd">Ctrl+,</span>
            </div>
            <div className="atom-welcome-card-desc">
              Configure One Dark / Atom Dark / One Light themes, fonts, tabs, and line wraps.
            </div>
          </div>

          <div className="atom-welcome-card" onClick={onOpenPythonConsole}>
            <div className="atom-welcome-card-title">
              <span>Pyre Python Engine</span>
              <span className="atom-kbd">F5</span>
            </div>
            <div className="atom-welcome-card-desc">
              Discover interpreters, create virtualenvs, and stream live stdout/stderr output.
            </div>
          </div>
        </div>

        <label className="atom-welcome-footer">
          <input
            type="checkbox"
            checked={settings.showWelcomeOnStart}
            onChange={(e) =>
              onUpdateSettings({ showWelcomeOnStart: e.target.checked })
            }
          />
          <span>Show Welcome Guide when opening Pyre IDE</span>
        </label>
      </div>
    </div>
  );
};
