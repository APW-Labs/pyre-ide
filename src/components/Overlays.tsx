import React, { useEffect, useMemo, useRef, useState } from "react";
import { CommandAction, ProjectFileEntry } from "../types/atom";
import { FileIcon } from "./FileIcon";
import { Octicon } from "./Octicon";

function renderHighlightedMatch(text: string, query: string): React.ReactNode {
  const q = query.trim().toLowerCase();
  if (!q) return text;

  const terms = q.split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  const matched = new Array<boolean>(text.length).fill(false);

  for (const term of terms) {
    let idx = lower.indexOf(term);
    if (idx >= 0) {
      for (let i = idx; i < idx + term.length; i++) matched[i] = true;
    } else {
      // fuzzy character fallback
      let pos = 0;
      for (const ch of term) {
        const found = lower.indexOf(ch, pos);
        if (found >= 0) {
          matched[found] = true;
          pos = found + 1;
        }
      }
    }
  }

  const parts: React.ReactNode[] = [];
  let i = 0;
  while (i < text.length) {
    const isMatch = matched[i];
    let j = i + 1;
    while (j < text.length && matched[j] === isMatch) j++;
    const slice = text.slice(i, j);
    parts.push(
      isMatch ? (
        <span key={i} className="atom-character-match">
          {slice}
        </span>
      ) : (
        <React.Fragment key={i}>{slice}</React.Fragment>
      )
    );
    i = j;
  }
  return parts;
}

interface CommandPaletteModalProps {
  open: boolean;
  commands: CommandAction[];
  onClose: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  commands,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  return (
    <div className="atom-overlay-backdrop" onClick={onClose}>
      <div className="atom-modal command-palette" onClick={(e) => e.stopPropagation()}>
        <div className="atom-modal-header">
          <input
            ref={inputRef}
            className="atom-modal-input"
            placeholder="Type a command..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && filtered[selectedIdx]) {
                e.preventDefault();
                const cmd = filtered[selectedIdx];
                onClose();
                cmd.run();
              }
            }}
          />
        </div>
        <div className="atom-select-list">
          {filtered.length === 0 ? (
            <div style={{ padding: "12px 14px", color: "var(--text-color-subtle)" }}>
              No matching commands found
            </div>
          ) : (
            filtered.map((cmd, idx) => (
              <div
                key={cmd.id}
                className={`atom-select-item ${idx === selectedIdx ? "selected" : ""}`}
                onClick={() => {
                  onClose();
                  cmd.run();
                }}
              >
                <div className="atom-select-primary">
                  <span style={{ color: "var(--text-color-subtle)", marginRight: "6px" }}>
                    {cmd.category}:
                  </span>
                  {renderHighlightedMatch(cmd.label, query)}
                </div>
                {cmd.shortcut && <span className="atom-key-binding">{cmd.shortcut}</span>}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

interface FuzzyFinderModalProps {
  open: boolean;
  files: ProjectFileEntry[];
  onSelectFile: (path: string) => void;
  onClose: () => void;
}

export const FuzzyFinderModal: React.FC<FuzzyFinderModalProps> = ({
  open,
  files,
  onSelectFile,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files.slice(0, 80);
    const terms = q.split(/\s+/);
    return files
      .filter((f) => {
        const hay = f.relative_path.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 80);
  }, [files, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  return (
    <div className="atom-overlay-backdrop" onClick={onClose}>
      <div className="atom-modal fuzzy-finder" onClick={(e) => e.stopPropagation()}>
        <div className="atom-modal-header">
          <input
            ref={inputRef}
            className="atom-modal-input"
            placeholder="Find file by name or path..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && filtered[selectedIdx]) {
                e.preventDefault();
                onSelectFile(filtered[selectedIdx].path);
                onClose();
              }
            }}
          />
        </div>
        <div className="atom-select-list">
          {filtered.length === 0 ? (
            <div style={{ padding: "12px 14px", color: "var(--text-color-subtle)" }}>
              No matching files in project
            </div>
          ) : (
            filtered.map((f, idx) => (
              <div
                key={f.path}
                className={`atom-select-item two-lines ${idx === selectedIdx ? "selected" : ""}`}
                onClick={() => {
                  onSelectFile(f.path);
                  onClose();
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                  <FileIcon name={f.name} size={15} />
                  <div style={{ minWidth: 0 }}>
                    <div className="atom-select-primary">
                      {renderHighlightedMatch(f.name, query)}
                    </div>
                    <div className="atom-select-secondary">
                      {renderHighlightedMatch(f.relative_path, query)}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

interface GrammarSelectorModalProps {
  open: boolean;
  grammars: string[];
  currentGrammar: string;
  onSelectGrammar: (grammar: string) => void;
  onClose: () => void;
}

export const GrammarSelectorModal: React.FC<GrammarSelectorModalProps> = ({
  open,
  grammars,
  currentGrammar,
  onSelectGrammar,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  if (!open) return null;

  const filtered = grammars.filter((g) =>
    g.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="atom-overlay-backdrop" onClick={onClose}>
      <div className="atom-modal" onClick={(e) => e.stopPropagation()}>
        <div className="atom-modal-header">
          <input
            ref={inputRef}
            className="atom-modal-input"
            placeholder="Select Grammar..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "Enter" && filtered[0]) {
                onSelectGrammar(filtered[0]);
                onClose();
              }
            }}
          />
        </div>
        <div className="atom-select-list mark-active">
          {filtered.map((g) => {
            const isActive = g === currentGrammar;
            return (
              <div
                key={g}
                className={`atom-select-item ${isActive ? "selected active" : ""}`}
                onClick={() => {
                  onSelectGrammar(g);
                  onClose();
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ width: "14px", display: "inline-flex", justifyContent: "center" }}>
                    {isActive && <Octicon name="check" size={14} color="var(--status-success)" />}
                  </span>
                  <span className="atom-select-primary">{g}</span>
                </div>
                {isActive && <span className="atom-select-secondary">Current</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface OpenFolderModalProps {
  open: boolean;
  currentPath: string;
  onOpenPath: (path: string) => void;
  onClose: () => void;
}

export const OpenFolderModal: React.FC<OpenFolderModalProps> = ({
  open,
  currentPath,
  onOpenPath,
  onClose,
}) => {
  const [pathInput, setPathInput] = useState(currentPath);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setPathInput(currentPath);
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    }
  }, [open, currentPath]);

  if (!open) return null;

  return (
    <div className="atom-overlay-backdrop" onClick={onClose}>
      <div className="atom-modal" onClick={(e) => e.stopPropagation()}>
        <div className="atom-modal-header" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-color-highlight)" }}>
            Open Project Folder
          </div>
          <input
            ref={inputRef}
            className="atom-modal-input"
            placeholder="/path/to/project"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "Enter" && pathInput.trim()) {
                onOpenPath(pathInput.trim());
                onClose();
              }
            }}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" }}>
            <button type="button" className="atom-btn single" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="atom-btn primary"
              onClick={() => {
                if (pathInput.trim()) {
                  onOpenPath(pathInput.trim());
                  onClose();
                }
              }}
            >
              Open Folder
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
