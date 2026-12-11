import React, { useEffect, useRef } from "react";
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
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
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
import { PythonIntelContext } from "../editor/pythonIntel";
import { CursorState, EditorSettings, EditorTab } from "../types/atom";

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
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartment = useRef(new Compartment());
  const langCompartment = useRef(new Compartment());
  const optionsCompartment = useRef(new Compartment());

  const callbacksRef = useRef({
    onChangeContent,
    onCursorChange,
    onSave,
    onFocusPane,
    onBlurEditor,
  });
  callbacksRef.current = {
    onChangeContent,
    onCursorChange,
    onSave,
    onFocusPane,
    onBlurEditor,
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

  // Update syntax grammar dynamically
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartment.current.reconfigure(
        getLanguageExtension(tab.grammar, () => intelContextRef.current)
      ),
    });
  }, [tab.grammar]);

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

  return (
    <div
      ref={containerRef}
      style={{ flex: 1, minHeight: 0, width: "100%", overflow: "hidden" }}
      onMouseDown={onFocusPane}
    />
  );
};
