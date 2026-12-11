import React, { useEffect, useRef } from "react";
import { Octicon } from "./Octicon";

interface FindAndReplaceBarProps {
  open: boolean;
  showReplace: boolean;
  searchTerm: string;
  replaceTerm: string;
  caseSensitive: boolean;
  useRegex: boolean;
  wholeWord: boolean;
  matchStats: { total: number; current: number };
  onChangeSearch: (v: string) => void;
  onChangeReplace: (v: string) => void;
  onToggleCaseSensitive: () => void;
  onToggleRegex: () => void;
  onToggleWholeWord: () => void;
  onFindNext: () => void;
  onFindPrev: () => void;
  onReplaceNext: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export const FindAndReplaceBar: React.FC<FindAndReplaceBarProps> = ({
  open,
  showReplace,
  searchTerm,
  replaceTerm,
  caseSensitive,
  useRegex,
  wholeWord,
  matchStats,
  onChangeSearch,
  onChangeReplace,
  onToggleCaseSensitive,
  onToggleRegex,
  onToggleWholeWord,
  onFindNext,
  onFindPrev,
  onReplaceNext,
  onReplaceAll,
  onClose,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    }
  }, [open]);

  if (!open) return null;

  const hasQuery = searchTerm.length > 0;
  const resultClass = hasQuery
    ? matchStats.total > 0
      ? "has-results"
      : "has-no-results"
    : "";

  return (
    <div
      className={`atom-find-panel ${resultClass}`}
      role="region"
      aria-label="Find and Replace"
    >
      <div className="atom-find-header">
        <span className="atom-find-title">
          {showReplace ? "Find and Replace in Current Buffer" : "Find in Current Buffer"}
        </span>
        <div className="atom-find-header-right">
          <div className="atom-btn-group">
            <button
              type="button"
              className={`atom-btn sm ${useRegex ? "selected" : ""}`}
              title="Use Regex"
              onClick={onToggleRegex}
            >
              .*
            </button>
            <button
              type="button"
              className={`atom-btn sm ${caseSensitive ? "selected" : ""}`}
              title="Match Case"
              onClick={onToggleCaseSensitive}
            >
              Aa
            </button>
            <button
              type="button"
              className={`atom-btn sm ${wholeWord ? "selected" : ""}`}
              title="Whole Word"
              onClick={onToggleWholeWord}
            >
              \b
            </button>
          </div>

          <button
            type="button"
            className="atom-icon-btn"
            title="Close Find Bar (Esc)"
            onClick={onClose}
          >
            <Octicon name="x" size={14} />
          </button>
        </div>
      </div>

      <div className="atom-find-row">
        <div className="atom-find-input-wrap">
          <input
            ref={inputRef}
            className="atom-find-input"
            placeholder="Find in current buffer"
            value={searchTerm}
            onChange={(e) => onChangeSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey) onFindPrev();
                else onFindNext();
              } else if (e.key === "Escape") {
                onClose();
              }
            }}
          />
          {hasQuery && (
            <span className="atom-find-count">
              {matchStats.total > 0
                ? `${matchStats.current || 1} of ${matchStats.total}`
                : "No results"}
            </span>
          )}
        </div>

        <div className="atom-btn-group">
          <button
            type="button"
            className="atom-btn sm"
            title="Find Previous (Shift+Enter)"
            onClick={onFindPrev}
          >
            <Octicon name="chevron-up" size={12} />
          </button>
          <button
            type="button"
            className="atom-btn sm"
            title="Find Next (Enter)"
            onClick={onFindNext}
          >
            <Octicon name="chevron-down" size={12} />
          </button>
        </div>
      </div>

      {showReplace && (
        <div className="atom-find-row">
          <div className="atom-find-input-wrap">
            <input
              className="atom-find-input"
              placeholder="Replace in current buffer"
              value={replaceTerm}
              onChange={(e) => onChangeReplace(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onReplaceNext();
                } else if (e.key === "Escape") {
                  onClose();
                }
              }}
            />
          </div>

          <div className="atom-btn-group">
            <button type="button" className="atom-btn sm" onClick={onReplaceNext}>
              Replace
            </button>
            <button type="button" className="atom-btn sm" onClick={onReplaceAll}>
              Replace All
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
