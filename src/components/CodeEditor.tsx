import React, { useEffect, useRef, useState } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  selectAll,
  toggleComment,
} from "@codemirror/commands";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
} from "@codemirror/language";
import {
  SearchQuery,
  findNext,
  findPrevious,
  highlightSelectionMatches,
  replaceAll,
  replaceNext,
  setSearchQuery,
} from "@codemirror/search";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { createAtomAutocompletion, completionKeymap } from "../editor/atomAutocomplete";
import { createIndentGuidesExtension } from "../editor/indentGuides";
import { createWrapGuideExtension } from "../editor/wrapGuide";
import { createAtomEditorTheme, getLanguageExtension } from "../editor/atomTheme";
import { PythonIntelContext, queryPythonRuntime } from "../editor/pythonIntel";
import {
  CursorState,
  EditorSettings,
  EditorTab,
  PythonLocationItem,
} from "../types/atom";

export interface EditorSearchControl {
  findNext: () => void;
  findPrev: () => void;
  replaceNext: () => void;
  replaceAll: () => void;
  getMatchStats: () => { total: number; current: number };
}

interface CodeEditorProps {
  tab: EditorTab;
  settings: EditorSettings;
  isActivePane: boolean;
  pythonPath: string;
  projectRoot: string;
  searchTerm: string;
  replaceTerm: string;
  caseSensitive: boolean;
  useRegex: boolean;
  wholeWord: boolean;
  searchOpen: boolean;
  onFocusPane: () => void;
  onBlurEditor?: (tabId: string) => void;
  onChangeContent: (tabId: string, nextContent: string) => void;
  onCursorChange: (cursor: CursorState) => void;
  onSave: (tabId: string) => void;
  onRegisterSearchControl?: (ctrl: EditorSearchControl | null) => void;
  onGotoLocations?: (
    kind: "definition" | "declaration" | "implementation" | "references",
    symbol: string,
    locations: PythonLocationItem[]
  ) => void;
  onOpenCommandPalette?: () => void;
  onOpenFind?: () => void;
  onSplitPane?: (direction: "horizontal" | "vertical") => void;
  onNotify?: (msg: string, kind?: "info" | "success" | "warning" | "error") => void;
}

interface EditorContextMenuState {
  x: number;
  y: number;
  hasSelection: boolean;
  wordAtCursor: string;
}

function extractWordAt(view: EditorView, pos: number): string {
  const wordRange = view.state.wordAt(pos);
  if (!wordRange) return "";
  return view.state.sliceDoc(wordRange.from, wordRange.to).trim();
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  tab,
  settings,
  isActivePane,
  pythonPath,
  projectRoot,
  searchTerm,
  replaceTerm,
  caseSensitive,
  useRegex,
  wholeWord,
  searchOpen,
  onFocusPane,
  onBlurEditor,
  onChangeContent,
  onCursorChange,
  onSave,
  onRegisterSearchControl,
  onGotoLocations,
  onOpenCommandPalette,
  onOpenFind,
  onSplitPane,
  onNotify,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [contextMenu, setContextMenu] = useState<EditorContextMenuState | null>(null);
  const themeCompartment = useRef(new Compartment());
  const langCompartment = useRef(new Compartment());
  const optionsCompartment = useRef(new Compartment());

  const callbacksRef = useRef({
    onChangeContent,
    onCursorChange,
    onSave,
    onFocusPane,
    onBlurEditor,
    onGotoLocations,
    onOpenCommandPalette,
    onOpenFind,
    onSplitPane,
    onNotify,
  });
  callbacksRef.current = {
    onChangeContent,
    onCursorChange,
    onSave,
    onFocusPane,
    onBlurEditor,
    onGotoLocations,
    onOpenCommandPalette,
    onOpenFind,
    onSplitPane,
    onNotify,
  };

  const activeTabIdRef = useRef(tab.id);
  activeTabIdRef.current = tab.id;

  const intelContextRef = useRef<PythonIntelContext>({
    pythonPath,
    filePath: tab.path,
    projectRoot,
    enableRuntimeAutocomplete: settings.enableRuntimeAutocomplete,
    enableHoverDocs: settings.enableHoverDocs,
    enableSyntaxDiagnostics: settings.enableSyntaxDiagnostics,
  });
  intelContextRef.current = {
    pythonPath,
    filePath: tab.path,
    projectRoot,
    enableRuntimeAutocomplete: settings.enableRuntimeAutocomplete,
    enableHoverDocs: settings.enableHoverDocs,
    enableSyntaxDiagnostics: settings.enableSyntaxDiagnostics,
  };

  const buildOptionsExtensions = (s: EditorSettings) => {
    const exts = [
      indentUnit.of(" ".repeat(s.tabLength)),
      EditorState.tabSize.of(s.tabLength),
    ];
    if (s.showLineNumbers) {
      exts.push(lineNumbers(), highlightActiveLineGutter());
    }
    if (s.softWrap) {
      exts.push(EditorView.lineWrapping);
    }
    if (s.showInvisibles) {
      exts.push(highlightSpecialChars());
    }
    if (s.showIndentGuide) {
      exts.push(createIndentGuidesExtension(s.tabLength));
    }
    if (s.showWrapGuide) {
      exts.push(createWrapGuideExtension(s.preferredLineLength));
    }
    return exts;
  };

  const runGoto = async (
    kind: "definition" | "declaration" | "implementation" | "references"
  ) => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    const head = sel.head;
    const lineInfo = view.state.doc.lineAt(head);
    const lineNum = lineInfo.number;
    const colNum = head - lineInfo.from;
    const symbol = extractWordAt(view, head);

    if (!symbol) {
      callbacksRef.current.onNotify?.("Place cursor on a symbol first.", "warning");
      return;
    }

    if (tab.grammar === "Python") {
      try {
        const res = await queryPythonRuntime(
          intelContextRef.current,
          view.state.doc.toString(),
          lineNum,
          colNum,
          "goto",
          kind
        );
        callbacksRef.current.onGotoLocations?.(kind, symbol, res?.locations || []);
        return;
      } catch (err) {
        callbacksRef.current.onNotify?.(`Symbol lookup failed: ${String(err)}`, "error");
        return;
      }
    }

    // Fallback in-buffer search for non-Python grammars
    const text = view.state.doc.toString();
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\b${escaped}\\b`, "g");
    const lines = text.split("\n");
    const found: PythonLocationItem[] = [];
    for (let i = 0; i < lines.length; i++) {
      regex.lastIndex = 0;
      const m = regex.exec(lines[i]);
      if (m) {
        found.push({
          file_path: tab.path || tab.title,
          relative_path: tab.title,
          line: i + 1,
          col: m.index,
          kind: kind === "references" ? "reference" : kind,
          preview: lines[i].trim(),
        });
        if (kind !== "references" && found.length >= 1) break;
      }
    }
    callbacksRef.current.onGotoLocations?.(kind, symbol, found);
  };

  const runGotoRef = useRef(runGoto);
  runGotoRef.current = runGoto;

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", closeMenu);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("keydown", onEsc);
    };
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    const saveKeymap = keymap.of([
      {
        key: "Mod-s",
        run: () => {
          callbacksRef.current.onSave(activeTabIdRef.current);
          return true;
        },
      },
      {
        key: "F12",
        run: () => {
          void runGotoRef.current("definition");
          return true;
        },
      },
      {
        key: "Shift-F12",
        run: () => {
          void runGotoRef.current("references");
          return true;
        },
      },
    ]);

    const state = EditorState.create({
      doc: tab.content,
      extensions: [
        saveKeymap,
        history(),
        foldGutter({
          markerDOM: (open) => {
            const el = document.createElement("span");
            el.className = `cm-atom-fold-marker atom-octicon ${open ? "open" : "closed"}`;
            el.setAttribute("aria-hidden", "true");
            // Atom text-editor.less: chevron-down (\f0a3) when open, chevron-right (\f078) when folded
            el.textContent = open ? "\uf0a3" : "\uf078";
            return el;
          },
        }),
        drawSelection(),
        rectangularSelection(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        createAtomAutocompletion(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        keymap.of([
          ...closeBracketsKeymap,
          ...completionKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        themeCompartment.current.of(
          createAtomEditorTheme(
            settings.uiTheme,
            settings.fontSize,
            settings.fontFamily,
            settings.lineHeight,
            {
              scrollPastEnd: settings.scrollPastEnd,
              fontLigatures: settings.fontLigatures,
              accentColor: settings.accentColor,
            }
          )
        ),
        langCompartment.current.of(
          getLanguageExtension(tab.grammar, () => intelContextRef.current)
        ),
        optionsCompartment.current.of(buildOptionsExtensions(settings)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const text = update.state.doc.toString();
            callbacksRef.current.onChangeContent(activeTabIdRef.current, text);
          }
          if (update.selectionSet || update.docChanged) {
            const sel = update.state.selection.main;
            const lineInfo = update.state.doc.lineAt(sel.head);
            const selectedText = update.state.sliceDoc(sel.from, sel.to);
            const selectionLines = sel.empty
              ? 0
              : selectedText.split("\n").length;
            callbacksRef.current.onCursorChange({
              line: lineInfo.number,
              col: sel.head - lineInfo.from + 1,
              selectionChars: Math.abs(sel.to - sel.from),
              selectionLines,
            });
          }
          if (update.focusChanged) {
            if (update.view.hasFocus) {
              callbacksRef.current.onFocusPane();
            } else {
              callbacksRef.current.onBlurEditor?.(activeTabIdRef.current);
            }
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });
    viewRef.current = view;

    const sel = view.state.selection.main;
    const lineInfo = view.state.doc.lineAt(sel.head);
    callbacksRef.current.onCursorChange({
      line: lineInfo.number,
      col: sel.head - lineInfo.from + 1,
      selectionChars: 0,
      selectionLines: 0,
    });

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Re-create editor instance when switching tab ID so each buffer keeps clean undo history
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  // Sync external document updates (e.g. reload)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== tab.content) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: tab.content },
      });
    }
  }, [tab.content]);

  // Jump to requested line (e.g., from Project Search)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !tab.scrollToLine) return;
    const clampedLine = Math.max(1, Math.min(tab.scrollToLine, view.state.doc.lines));
    const lineObj = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineObj.from },
      effects: EditorView.scrollIntoView(lineObj.from, { y: "center" }),
    });
    view.focus();
  }, [tab.scrollToLine, tab.id]);

  // Update theme / typography dynamically
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        themeCompartment.current.reconfigure(
          createAtomEditorTheme(
            settings.uiTheme,
            settings.fontSize,
            settings.fontFamily,
            settings.lineHeight,
            {
              scrollPastEnd: settings.scrollPastEnd,
              fontLigatures: settings.fontLigatures,
              accentColor: settings.accentColor,
            }
          )
        ),
        optionsCompartment.current.reconfigure(buildOptionsExtensions(settings)),
      ],
    });
  }, [
    settings.uiTheme,
    settings.accentColor,
    settings.fontSize,
    settings.fontFamily,
    settings.fontLigatures,
    settings.lineHeight,
    settings.tabLength,
    settings.preferredLineLength,
    settings.showWrapGuide,
    settings.softWrap,
    settings.scrollPastEnd,
    settings.showLineNumbers,
    settings.showIndentGuide,
    settings.showInvisibles,
  ]);

  // Update syntax grammar or diagnostics toggle dynamically
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartment.current.reconfigure(
        getLanguageExtension(tab.grammar, () => intelContextRef.current)
      ),
    });
  }, [tab.grammar, settings.enableSyntaxDiagnostics]);

  // Sync Find & Replace query with CodeMirror search extension
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const query = new SearchQuery({
      search: searchOpen ? searchTerm : "",
      replace: replaceTerm,
      caseSensitive,
      regexp: useRegex,
      wholeWord,
    });
    view.dispatch({ effects: setSearchQuery.of(query) });
  }, [searchOpen, searchTerm, replaceTerm, caseSensitive, useRegex, wholeWord, tab.id]);

  useEffect(() => {
    if (!isActivePane || !onRegisterSearchControl) return;
    const ctrl: EditorSearchControl = {
      findNext: () => {
        if (viewRef.current) findNext(viewRef.current);
      },
      findPrev: () => {
        if (viewRef.current) findPrevious(viewRef.current);
      },
      replaceNext: () => {
        if (viewRef.current) replaceNext(viewRef.current);
      },
      replaceAll: () => {
        if (viewRef.current) replaceAll(viewRef.current);
      },
      getMatchStats: () => {
        const view = viewRef.current;
        if (!view || !searchTerm) return { total: 0, current: 0 };
        try {
          const query = new SearchQuery({
            search: searchTerm,
            caseSensitive,
            regexp: useRegex,
            wholeWord,
          });
          if (!query.valid) return { total: 0, current: 0 };
          const cursor = query.getCursor(view.state.doc);
          const sel = view.state.selection.main;
          let total = 0;
          let current = 0;
          let next = cursor.next();
          while (!next.done) {
            total += 1;
            if (next.value.from <= sel.from && next.value.to >= sel.to) {
              current = total;
            }
            if (total > 2000) break;
            next = cursor.next();
          }
          return { total, current };
        } catch {
          return { total: 0, current: 0 };
        }
      },
    };
    onRegisterSearchControl(ctrl);
    return () => onRegisterSearchControl(null);
  }, [isActivePane, onRegisterSearchControl, searchTerm, caseSensitive, useRegex, wholeWord]);

  if (tab.isBinary) {
    return (
      <div
        className="atom-empty-pane"
        onClick={onFocusPane}
      >
        <p style={{ color: "var(--text-color-highlight)", fontSize: "14px", margin: 0 }}>
          Binary or large file cannot be rendered in the text editor
        </p>
        <p style={{ margin: 0 }}>{tab.path}</p>
      </div>
    );
  }

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onFocusPane();
    const view = viewRef.current;
    if (!view) return;

    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    let sel = view.state.selection.main;
    if (pos !== null && (pos < sel.from || pos > sel.to)) {
      view.dispatch({ selection: { anchor: pos } });
      sel = view.state.selection.main;
    }

    const menuWidth = 235;
    const menuHeight = 400;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);

    setContextMenu({
      x: Math.max(8, x),
      y: Math.max(8, y),
      hasSelection: !sel.empty,
      wordAtCursor: extractWordAt(view, sel.head),
    });
  };

  const handleCut = async () => {
    const view = viewRef.current;
    setContextMenu(null);
    if (!view) return;
    const sel = view.state.selection.main;
    if (sel.empty) return;
    const text = view.state.sliceDoc(sel.from, sel.to);
    await navigator.clipboard?.writeText(text).catch(() => {});
    view.dispatch({ changes: { from: sel.from, to: sel.to, insert: "" } });
    view.focus();
  };

  const handleCopy = async () => {
    const view = viewRef.current;
    setContextMenu(null);
    if (!view) return;
    const sel = view.state.selection.main;
    const text = sel.empty
      ? view.state.doc.lineAt(sel.head).text
      : view.state.sliceDoc(sel.from, sel.to);
    await navigator.clipboard?.writeText(text).catch(() => {});
    view.focus();
  };

  const handlePaste = async () => {
    const view = viewRef.current;
    setContextMenu(null);
    if (!view) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text !== undefined) {
        const sel = view.state.selection.main;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: text },
          selection: { anchor: sel.from + text.length },
        });
      }
    } catch (err) {
      onNotify?.(`Clipboard read blocked: ${String(err)}`, "warning");
    }
    view.focus();
  };

  const handleShowDocs = async () => {
    const view = viewRef.current;
    setContextMenu(null);
    if (!view) return;
    const sel = view.state.selection.main;
    const lineInfo = view.state.doc.lineAt(sel.head);
    const res = await queryPythonRuntime(
      intelContextRef.current,
      view.state.doc.toString(),
      lineInfo.number,
      sel.head - lineInfo.from,
      "hover"
    );
    if (res?.hover?.doc) {
      const firstLine = res.hover.doc.split("\n")[0];
      onNotify?.(`${res.hover.signature || res.hover.name}: ${firstLine}`, "info");
    } else if (res?.hover?.signature) {
      onNotify?.(res.hover.signature, "info");
    } else {
      onNotify?.("No documentation found at cursor.", "info");
    }
    view.focus();
  };

  return (
    <>
      <div
        ref={containerRef}
        style={{ flex: 1, minHeight: 0, width: "100%", overflow: "hidden" }}
        onMouseDown={onFocusPane}
        onContextMenu={handleContextMenu}
      />

      {contextMenu && (
        <div
          className="atom-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y, minWidth: "225px" }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="atom-menu-option"
            disabled={!contextMenu.hasSelection}
            onClick={handleCut}
          >
            <span>Cut</span>
            <span className="atom-menu-shortcut">Ctrl+X</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={handleCopy}
          >
            <span>{contextMenu.hasSelection ? "Copy" : "Copy Line"}</span>
            <span className="atom-menu-shortcut">Ctrl+C</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={handlePaste}
          >
            <span>Paste</span>
            <span className="atom-menu-shortcut">Ctrl+V</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              setContextMenu(null);
              if (viewRef.current) {
                selectAll(viewRef.current);
                viewRef.current.focus();
              }
            }}
          >
            <span>Select All</span>
            <span className="atom-menu-shortcut">Ctrl+A</span>
          </button>

          <div className="atom-menu-separator" />

          <button
            type="button"
            className="atom-menu-option"
            disabled={!contextMenu.wordAtCursor}
            onClick={() => {
              setContextMenu(null);
              void runGoto("definition");
            }}
          >
            <span>Go to Definition</span>
            <span className="atom-menu-shortcut">F12</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            disabled={!contextMenu.wordAtCursor}
            onClick={() => {
              setContextMenu(null);
              void runGoto("declaration");
            }}
          >
            <span>Go to Declaration</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            disabled={!contextMenu.wordAtCursor}
            onClick={() => {
              setContextMenu(null);
              void runGoto("implementation");
            }}
          >
            <span>Go to Implementation</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            disabled={!contextMenu.wordAtCursor}
            onClick={() => {
              setContextMenu(null);
              void runGoto("references");
            }}
          >
            <span>Find All References</span>
            <span className="atom-menu-shortcut">Shift+F12</span>
          </button>
          {tab.grammar === "Python" && (
            <button
              type="button"
              className="atom-menu-option"
              disabled={!contextMenu.wordAtCursor}
              onClick={handleShowDocs}
            >
              <span>Show Documentation</span>
            </button>
          )}

          <div className="atom-menu-separator" />

          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              setContextMenu(null);
              if (viewRef.current) {
                toggleComment(viewRef.current);
                viewRef.current.focus();
              }
            }}
          >
            <span>Toggle Comment</span>
            <span className="atom-menu-shortcut">Ctrl+/</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              setContextMenu(null);
              onOpenFind?.();
            }}
          >
            <span>Find in Buffer</span>
            <span className="atom-menu-shortcut">Ctrl+F</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              setContextMenu(null);
              onOpenCommandPalette?.();
            }}
          >
            <span>Command Palette...</span>
            <span className="atom-menu-shortcut">Ctrl+Shift+P</span>
          </button>

          <div className="atom-menu-separator" />

          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              setContextMenu(null);
              onSplitPane?.("horizontal");
            }}
          >
            <span>Split Right</span>
          </button>
          <button
            type="button"
            className="atom-menu-option"
            onClick={() => {
              setContextMenu(null);
              onSplitPane?.("vertical");
            }}
          >
            <span>Split Down</span>
          </button>
        </div>
      )}
    </>
  );
};
