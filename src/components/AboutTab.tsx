import React, { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Octicon } from "./Octicon";
import pyreIcon from "../assets/pyre-icon.png";
import contributorsData from "../data/contributors.json";

interface AboutTabProps {
  onCopyText: (label: string, value: string) => void;
  onOpenWelcome: () => void;
  onOpenSettings: () => void;
}

interface Contributor {
  id: string;
  name: string;
  role: string;
  github: string;
  handle?: string;
}

const contributors = contributorsData.contributors as Contributor[];

const openExternal = async (url: string) => {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
};

const handleOf = (c: Contributor) => c.handle ?? c.github.split("/").filter(Boolean).pop() ?? c.name;

/** GitHub avatar with an initial-letter placeholder that stays if offline / rate-limited. */
const Avatar: React.FC<{ contributor: Contributor }> = ({ contributor }) => {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <span className="pyre-person-avatar" aria-hidden="true">
      <span className="pyre-person-initial">{contributor.name.slice(0, 1).toUpperCase()}</span>
      {!failed && (
        <img
          className={`pyre-person-photo${loaded ? " loaded" : ""}`}
          src={`https://github.com/${encodeURIComponent(handleOf(contributor))}.png?size=96`}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
};

export const AboutTab: React.FC<AboutTabProps> = ({
  onCopyText,
  onOpenWelcome,
  onOpenSettings,
}) => {
  const [showMore, setShowMore] = useState(false);

  return (
    <div className="atom-about pyre-about">
      <div className="pyre-about-container">
        <header className="pyre-about-hero">
          <img className="pyre-about-icon" src={pyreIcon} alt="Pyre IDE" draggable={false} />
          <h1 className="pyre-about-title">
            PYRE <span>IDE</span>
          </h1>
          <p className="pyre-about-sub">by APW Labs</p>

          <div className="pyre-about-chips">
            <button
              type="button"
              className="pyre-chip"
              title="Click to copy version"
              onClick={() => onCopyText("Version", "Pyre IDE 1.0.0 Beta · APW Labs")}
            >
              1.0.0 Beta
              <Octicon name="clippy" size={12} />
            </button>
            <button
              type="button"
              className="pyre-chip"
              aria-expanded={showMore}
              onClick={() => setShowMore((v) => !v)}
            >
              {showMore ? "Hide build info" : "Build info"}
            </button>
          </div>

          {showMore && (
            <div className="pyre-about-build">
              <button
                type="button"
                className="pyre-about-build-row"
                onClick={() => onCopyText("Frontend", "React 19 + TypeScript 6 + CodeMirror 6")}
              >
                <span>Frontend</span>
                <strong>React 19 · CodeMirror 6</strong>
                <Octicon name="clippy" size={12} />
              </button>
              <button
                type="button"
                className="pyre-about-build-row"
                onClick={() => onCopyText("Runtime", "Tauri 2 (Rust) + Vite 8")}
              >
                <span>Runtime</span>
                <strong>Tauri 2 (Rust) · Vite 8</strong>
                <Octicon name="clippy" size={12} />
              </button>
            </div>
          )}
        </header>

        <section className="pyre-about-card pyre-about-status">
          <Octicon name="squirrel" size={26} color="var(--text-color-subtle)" />
          <div>
            <strong>Pyre IDE is ready for development.</strong>
            <span>Built with React 19, TypeScript, Rust, Tauri 2, and CodeMirror 6.</span>
          </div>
        </section>

        <div className="pyre-about-actions">
          <div className="atom-btn-group">
            <button type="button" className="atom-btn" onClick={onOpenWelcome}>
              Welcome Guide
            </button>
            <button type="button" className="atom-btn" onClick={onOpenSettings}>
              Settings
            </button>
          </div>
        </div>

        <section aria-labelledby="pyre-contrib-title">
          <h2 className="pyre-about-section-title" id="pyre-contrib-title">
            Contributors
          </h2>
          <div className="pyre-people">
            {contributors.map((c) => (
              <a
                key={c.id}
                className="pyre-person"
                href={c.github}
                title={c.github}
                onClick={(e) => {
                  e.preventDefault();
                  void openExternal(c.github);
                }}
              >
                <Avatar contributor={c} />
                <span className="pyre-person-info">
                  <span className="pyre-person-name">{c.name}</span>
                  <span className="pyre-person-role">{c.role}</span>
                </span>
                <Octicon name="mark-github" size={16} className="pyre-person-gh" />
              </a>
            ))}
          </div>
        </section>

        <footer className="pyre-about-footer">
          <Octicon name="code" size={16} />
          <span>with</span>
          <Octicon name="heart" size={14} color="#e06c75" />
          <span>
            by <strong>APW Labs</strong>
          </span>
        </footer>
      </div>
    </div>
  );
};