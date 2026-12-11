import React, { useState } from "react";
import { Octicon } from "./Octicon";
import { AtomWordmarkLogo } from "./WelcomeTab";

interface AboutTabProps {
  onCopyText: (label: string, value: string) => void;
  onOpenWelcome: () => void;
  onOpenSettings: () => void;
}

export const AboutTab: React.FC<AboutTabProps> = ({
  onCopyText,
  onOpenWelcome,
  onOpenSettings,
}) => {
  const [showMore, setShowMore] = useState(false);

  return (
    <div className="atom-about">
      <div className="atom-about-container">
        <header className="atom-about-header">
          <div className="atom-about-atom-io">
            <AtomWordmarkLogo className="atom-about-logo" />
          </div>

          <div className="atom-about-header-info">
            <button
              type="button"
              className="atom-about-version-container"
              title="Click to copy version"
              onClick={() => onCopyText("Version", "Pyre IDE 0.1.0 (Atom 1.65 UI)")}
            >
              <span className="atom-about-version">0.1.0 · Atom 1.65 UI</span>
              <Octicon name="clippy" size={14} className="atom-about-copy-version" />
            </button>
          </div>

          <button
            type="button"
            className="atom-about-version-container atom-about-more-toggle"
            onClick={() => setShowMore((v) => !v)}
          >
            <span className="atom-about-more-expand">
              {showMore ? "Hide" : "Show more"}
            </span>
          </button>

          {showMore && (
            <div className="atom-about-more-info">
              <button
                type="button"
                className="atom-about-version-container"
                onClick={() => onCopyText("Frontend", "React 19 + TypeScript 6 + CodeMirror 6")}
              >
                <span className="atom-about-more-version">
                  Frontend: React 19 · CodeMirror 6{" "}
                </span>
                <Octicon name="clippy" size={12} />
              </button>
              <button
                type="button"
                className="atom-about-version-container"
                onClick={() => onCopyText("Runtime", "Tauri 2 (Rust) + Vite 8")}
              >
                <span className="atom-about-more-version">
                  Runtime: Tauri 2 (Rust) · Vite 8{" "}
                </span>
                <Octicon name="clippy" size={12} />
              </button>
            </div>
          )}
        </header>

        <div className="atom-about-updates">
          <div className="atom-about-updates-box">
            <Octicon name="squirrel" size={26} color="var(--text-color-subtle)" />
            <div className="atom-about-updates-status">
              <span className="atom-about-updates-label is-strong">
                Pyre IDE is running the latest Atom UI architecture.
              </span>
              <span className="atom-about-updates-label">
                Modernized into React 19, TypeScript, CSS Custom Properties, and CodeMirror 6.
              </span>
            </div>
          </div>
        </div>

        <div className="atom-about-actions">
          <div className="atom-btn-group">
            <button type="button" className="atom-btn" onClick={onOpenWelcome}>
              Welcome Guide
            </button>
            <button type="button" className="atom-btn" onClick={onOpenSettings}>
              Settings
            </button>
          </div>
        </div>

        <div className="atom-about-love">
          <Octicon name="code" size={22} />
          <span> with </span>
          <Octicon name="heart" size={20} color="#e06c75" />
          <span> by </span>
          <Octicon name="logo-github" size={44} />
        </div>

        <div className="atom-about-credits">
          <span>And the awesome </span>
          <span className="atom-text-highlight">Atom &amp; Pyre IDE Community</span>
        </div>
      </div>
    </div>
  );
};
