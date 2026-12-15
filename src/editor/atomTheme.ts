import { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { python, pythonLanguage } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { java, kotlin } from "./javaKotlinLang";
import { UiTheme } from "../types/atom";
import { createPythonRuntimeCompletionSource } from "./atomAutocomplete";
import {
  PythonIntelContext,
  createPythonHoverTooltip,
} from "./pythonIntel";
import { createRegularDiagnosticsExtension } from "./syntaxDiagnostics";

export const ATOM_GRAMMARS = [
  "Plain Text",
  "Python",
  "Java",
  "Kotlin",
  "Rust",
  "TypeScript",
  "TypeScript React",
  "JavaScript",
  "JavaScript React",
  "JSON",
  "CSS",
  "HTML",
  "Markdown",
  "TOML",
  "Shell",
];

export function detectGrammar(filePath: string | null, title: string): string {
  const target = (filePath || title).toLowerCase();
  if (target.endsWith(".py") || target.endsWith(".pyw") || target.endsWith(".pyi")) return "Python";
  if (target.endsWith(".java")) return "Java";
  if (target.endsWith(".kt") || target.endsWith(".kts")) return "Kotlin";
  if (target.endsWith(".rs")) return "Rust";
  if (target.endsWith(".tsx")) return "TypeScript React";
  if (target.endsWith(".ts")) return "TypeScript";
  if (target.endsWith(".jsx")) return "JavaScript React";
  if (target.endsWith(".js") || target.endsWith(".mjs") || target.endsWith(".cjs")) return "JavaScript";
  if (target.endsWith(".json") || target.endsWith(".jsonc")) return "JSON";
  if (target.endsWith(".css") || target.endsWith(".less") || target.endsWith(".scss")) return "CSS";
  if (target.endsWith(".html") || target.endsWith(".htm") || target.endsWith(".svg")) return "HTML";
  if (target.endsWith(".md") || target.endsWith(".markdown")) return "Markdown";
  if (target.endsWith(".toml")) return "TOML";
  if (target.endsWith(".sh") || target.endsWith(".bash") || target.endsWith(".zsh")) return "Shell";
  return "Plain Text";
}

export function getLanguageExtension(
  grammar: string,
  getPythonCtx?: () => PythonIntelContext
): Extension[] {
  const diagExt = createRegularDiagnosticsExtension(grammar, getPythonCtx);
  switch (grammar) {
    case "Python": {
      const exts: Extension[] = [python(), diagExt];
      if (getPythonCtx) {
        exts.push(
          pythonLanguage.data.of({
            autocomplete: createPythonRuntimeCompletionSource(getPythonCtx),
          }),
          createPythonHoverTooltip(getPythonCtx)
        );
      }
      return exts;
    }
    case "Java":
      return [java(), diagExt];
    case "Kotlin":
      return [kotlin(), diagExt];
    case "Rust":
      return [rust(), diagExt];
    case "TypeScript":
      return [javascript({ typescript: true }), diagExt];
    case "TypeScript React":
      return [javascript({ typescript: true, jsx: true }), diagExt];
    case "JavaScript":
      return [javascript(), diagExt];
    case "JavaScript React":
      return [javascript({ jsx: true }), diagExt];
    case "JSON":
      return [json(), diagExt];
    case "CSS":
      return [css(), diagExt];
    case "HTML":
      return [html(), diagExt];
    case "Markdown":
      return [markdown()];
    default:
      return [];
  }
}

interface AtomSyntaxPalette {
  bg: string;
  fg: string;
  gutterBg: string;
  gutterFg: string;
  gutterActiveFg: string;
  gutterActiveBg: string;
  gutterBorder: string;
  activeLine: string;
  selection: string;
  selectionMatch: string;
  cursor: string;
  matchingBracketBg: string;
  matchingBracketBorder: string;
  foldPlaceholderBg: string;
  foldPlaceholderBorder: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipSelectedBg: string;
  tooltipSelectedFg: string;
  tooltipHoverBg: string;
  tooltipShadow: string;
  searchMatch: string;
  searchMatchBorder: string;
  searchSelected: string;
  searchSelectedBorder: string;
  indentGuide: string;
  scrollbarTrack: string;
  scrollbarThumb: string;
  // Language token colors from Atom's syntax packages
  keyword: string;
  variable: string;
  variableSpecial: string;
  tagAndAttrTag: string;
  attribute: string;
  function: string;
  constant: string;
  typeAndClass: string;
  operatorAndCyan: string;
  string: string;
  comment: string;
  invalidFg: string;
  invalidBg: string;
}

// Exact palette from packages/one-dark-syntax/styles/colors.less & syntax-variables.less
const oneDarkPalette: AtomSyntaxPalette = {
  bg: "#282c34",
  fg: "#abb2bf",
  gutterBg: "#282c34",
  gutterFg: "#495162",
  gutterActiveFg: "#abb2bf",
  gutterActiveBg: "#383e4a",
  gutterBorder: "transparent",
  activeLine: "hsla(220, 100%, 80%, 0.04)",
  selection: "#3e4451",
  selectionMatch: "rgba(171, 178, 191, 0.14)",
  cursor: "#528bff",
  matchingBracketBg: "transparent",
  matchingBracketBorder: "#528bff",
  foldPlaceholderBg: "transparent",
  foldPlaceholderBorder: "transparent",
  tooltipBg: "#252930",
  tooltipBorder: "#181a1f",
  tooltipSelectedBg: "#383d48",
  tooltipSelectedFg: "#ffffff",
  tooltipHoverBg: "rgba(255, 255, 255, 0.04)",
  tooltipShadow: "0 6px 12px -2px hsla(0, 0%, 0%, 0.4)",
  searchMatch: "rgba(82, 139, 255, 0.24)",
  searchMatchBorder: "transparent",
  searchSelected: "rgba(82, 139, 255, 0.24)",
  searchSelectedBorder: "#528bff",
  indentGuide: "rgba(171, 178, 191, 0.15)",
  scrollbarTrack: "#282c34",
  scrollbarThumb: "#495060",
  keyword: "#c678dd",
  variable: "#abb2bf",
  variableSpecial: "#e06c75",
  tagAndAttrTag: "#e06c75",
  attribute: "#d19a66",
  function: "#61afef",
  constant: "#d19a66",
  typeAndClass: "#e5c07b",
  operatorAndCyan: "#56b6c2",
  string: "#98c379",
  comment: "#5c6370",
  invalidFg: "#ffffff",
  invalidBg: "#e05252",
};

// Exact palette from packages/atom-dark-syntax/styles/syntax-variables.less & syntax/base.less
const atomDarkPalette: AtomSyntaxPalette = {
  bg: "#1d1f21",
  fg: "#c5c8c6",
  gutterBg: "#292c2f",
  gutterFg: "#c5c8c6",
  gutterActiveFg: "#c5c8c6",
  gutterActiveBg: "rgba(255, 255, 255, 0.14)",
  gutterBorder: "rgba(0, 0, 0, 0.45)",
  activeLine: "rgba(255, 255, 255, 0.04)",
  selection: "#444444",
  selectionMatch: "rgba(197, 200, 198, 0.14)",
  cursor: "#ffffff",
  matchingBracketBg: "transparent",
  matchingBracketBorder: "#f8de7e",
  foldPlaceholderBg: "transparent",
  foldPlaceholderBorder: "transparent",
  tooltipBg: "#202123",
  tooltipBorder: "rgba(255, 255, 255, 0.07)",
  tooltipSelectedBg: "#4182c4",
  tooltipSelectedFg: "#ffffff",
  tooltipHoverBg: "rgba(255, 255, 255, 0.07)",
  tooltipShadow: "0 8px 20px rgba(0, 0, 0, 0.55)",
  searchMatch: "rgba(136, 136, 136, 0.35)",
  searchMatchBorder: "transparent",
  searchSelected: "rgba(255, 255, 255, 0.18)",
  searchSelectedBorder: "#ffffff",
  indentGuide: "rgba(197, 200, 198, 0.2)",
  scrollbarTrack: "#1d1f21",
  scrollbarThumb: "rgba(92, 92, 92, 0.6)",
  keyword: "#96cbfe",
  variable: "#c5c8c6",
  variableSpecial: "#c6c5fe",
  tagAndAttrTag: "#96cbfe",
  attribute: "#ff73fd",
  function: "#ffd2a7",
  constant: "#ff73fd",
  typeAndClass: "#ffffb6",
  operatorAndCyan: "#ededed",
  string: "#a8ff60",
  comment: "#8a8a8a",
  invalidFg: "#fd5ff1",
  invalidBg: "rgba(86, 45, 86, 0.75)",
};

// Exact palette from packages/one-light-syntax/styles/colors.less & syntax-variables.less
const oneLightPalette: AtomSyntaxPalette = {
  bg: "#fafafa",
  fg: "#383a42",
  gutterBg: "#fafafa",
  gutterFg: "#9d9d9f",
  gutterActiveFg: "#383a42",
  gutterActiveBg: "#ececed",
  gutterBorder: "transparent",
  activeLine: "hsla(230, 100%, 40%, 0.04)",
  selection: "#e5e5e6",
  selectionMatch: "rgba(56, 58, 66, 0.10)",
  cursor: "#526fff",
  matchingBracketBg: "transparent",
  matchingBracketBorder: "#526fff",
  foldPlaceholderBg: "transparent",
  foldPlaceholderBorder: "transparent",
  tooltipBg: "#f2f2f3",
  tooltipBorder: "#d2d2d4",
  tooltipSelectedBg: "#dbdbdc",
  tooltipSelectedFg: "#121417",
  tooltipHoverBg: "rgba(0, 0, 0, 0.04)",
  tooltipShadow: "0 6px 12px -2px hsla(0, 0%, 0%, 0.16)",
  searchMatch: "rgba(82, 111, 255, 0.20)",
  searchMatchBorder: "transparent",
  searchSelected: "rgba(82, 111, 255, 0.24)",
  searchSelectedBorder: "#526fff",
  indentGuide: "rgba(56, 58, 66, 0.20)",
  scrollbarTrack: "#fafafa",
  scrollbarThumb: "#c4c4c6",
  keyword: "#a626a4",
  variable: "#383a42",
  variableSpecial: "#e45649",
  tagAndAttrTag: "#e45649",
  attribute: "#986801",
  function: "#4078f2",
  constant: "#986801",
  typeAndClass: "#c18401",
  operatorAndCyan: "#0184bc",
  string: "#50a14f",
  comment: "#a0a1a7",
  invalidFg: "#ffffff",
  invalidBg: "#e45649",
};

// Exact palette from packages/atom-light-syntax/styles/syntax-variables.less
const atomLightPalette: AtomSyntaxPalette = {
  bg: "#ffffff",
  fg: "#555555",
  gutterBg: "#ffffff",
  gutterFg: "#555555",
  gutterActiveFg: "#222222",
  gutterActiveBg: "rgba(255, 255, 134, 0.34)",
  gutterBorder: "#eeeeee",
  activeLine: "rgba(0, 0, 0, 0.03)",
  selection: "#afc4da",
  selectionMatch: "rgba(175, 196, 218, 0.35)",
  cursor: "#000000",
  matchingBracketBg: "transparent",
  matchingBracketBorder: "#6699cc",
  foldPlaceholderBg: "transparent",
  foldPlaceholderBorder: "transparent",
  tooltipBg: "#ececec",
  tooltipBorder: "#9f9f9f",
  tooltipSelectedBg: "#6aa5e9",
  tooltipSelectedFg: "#ffffff",
  tooltipHoverBg: "rgba(0, 0, 0, 0.06)",
  tooltipShadow: "0 6px 14px rgba(0, 0, 0, 0.16)",
  searchMatch: "rgba(153, 153, 153, 0.25)",
  searchMatchBorder: "transparent",
  searchSelected: "rgba(106, 165, 233, 0.35)",
  searchSelectedBorder: "#000000",
  indentGuide: "rgba(85, 85, 85, 0.20)",
  scrollbarTrack: "#ffffff",
  scrollbarThumb: "#c1c1c1",
  keyword: "#222222",
  variable: "#008080",
  variableSpecial: "#008080",
  tagAndAttrTag: "#008080",
  attribute: "#445588",
  function: "#990000",
  constant: "#009999",
  typeAndClass: "#606aa1",
  operatorAndCyan: "#333333",
  string: "#718c00",
  comment: "#999988",
  invalidFg: "#ffffff",
  invalidBg: "#dd1144",
};

export function createAtomEditorTheme(
  uiTheme: UiTheme,
  fontSize: number,
  fontFamily: string,
  lineHeight: number,
  options?: {
    scrollPastEnd?: boolean;
    fontLigatures?: boolean;
    accentColor?: string;
  }
): Extension {
  const scrollPastEnd = options?.scrollPastEnd ?? true;
  const fontLigatures = options?.fontLigatures ?? true;
  const basePalette =
    uiTheme === "one-light"
      ? oneLightPalette
      : uiTheme === "atom-light"
        ? atomLightPalette
        : uiTheme === "atom-dark"
          ? atomDarkPalette
          : oneDarkPalette;
  const customAccent = options?.accentColor?.trim();
  const p = customAccent
    ? {
        ...basePalette,
        cursor: customAccent,
        matchingBracketBorder: customAccent,
        searchSelectedBorder: customAccent,
      }
    : basePalette;
  const isDark = uiTheme === "one-dark" || uiTheme === "atom-dark";

  const editorTheme = EditorView.theme(
    {
      "&": {
        color: p.fg,
        backgroundColor: p.bg,
        height: "100%",
        fontSize: `${fontSize}px`,
        fontFamily,
        "--atom-indent-guide": p.indentGuide,
      },
      ".cm-scroller": {
        fontFamily,
        fontVariantLigatures: fontLigatures ? "contextual" : "none",
        lineHeight: String(lineHeight),
        overflow: "auto",
      },
      ".cm-scroller::-webkit-scrollbar-track": {
        background: p.scrollbarTrack,
      },
      ".cm-scroller::-webkit-scrollbar-corner": {
        background: p.scrollbarTrack,
      },
      ".cm-scroller::-webkit-scrollbar-thumb": {
        borderColor: p.scrollbarTrack,
        background: p.scrollbarThumb,
        backgroundClip: "content-box",
      },
      ".cm-content": {
        caretColor: p.cursor,
        padding: scrollPastEnd ? "4px 0 48vh 0" : "4px 0 24px 0",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: p.cursor,
        borderLeftWidth: "2px",
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: p.selection,
        },
      ".cm-activeLine": {
        backgroundColor: p.activeLine,
      },
      ".cm-gutters": {
        backgroundColor: p.gutterBg,
        color: p.gutterFg,
        border: "none",
        borderRight: p.gutterBorder === "transparent" ? "none" : `1px solid ${p.gutterBorder}`,
        userSelect: "none",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        padding: "0 4px 0 12px",
        minWidth: "40px",
        color: p.gutterFg,
        opacity: "0.65",
        fontVariantNumeric: "tabular-nums",
        transition: "color 120ms ease, opacity 120ms ease",
      },
      ".cm-activeLineGutter": {
        backgroundColor: p.gutterActiveBg,
        color: p.gutterActiveFg,
        opacity: "1 !important",
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 4px 0 0",
        color: p.gutterFg,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      },
      ".cm-foldPlaceholder": {
        backgroundColor: p.foldPlaceholderBg,
        border: `1px solid ${p.foldPlaceholderBorder}`,
        color: p.gutterActiveFg,
        borderRadius: "2px",
        padding: "0 3px",
        margin: "0 1px",
        fontSize: "0.9em",
      },
      ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
        backgroundColor: p.matchingBracketBg,
        borderBottom: `1px solid ${p.matchingBracketBorder}`,
        outline: "none",
        borderRadius: "0",
      },
      ".cm-selectionMatch": {
        backgroundColor: p.selectionMatch,
        borderRadius: "2px",
      },
      ".cm-searchMatch": {
        backgroundColor: p.searchMatch,
        border: `2px solid ${p.searchMatchBorder}`,
        borderRadius: "2px",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: p.searchSelected,
        border: `2px solid ${p.searchSelectedBorder}`,
      },
      ".cm-tooltip": {
        border: `1px solid ${p.tooltipBorder}`,
        backgroundColor: p.tooltipBg,
        color: p.fg,
        borderRadius: "3px",
        boxShadow: p.tooltipShadow,
      },
      ".cm-tooltip.cm-tooltip-autocomplete": {
        overflow: "hidden",
        border: `1px solid ${p.tooltipBorder}`,
        backgroundColor: p.tooltipBg,
        boxShadow: p.tooltipShadow,
        borderRadius: "3px",
        padding: "0",
      },
      ".cm-tooltip-autocomplete > ul": {
        fontFamily,
        fontSize: `${Math.max(12, fontSize - 1)}px`,
        minWidth: "250px",
        maxWidth: "min(560px, 90vw)",
        maxHeight: "268px",
        padding: "0",
        margin: "0",
      },
      ".cm-tooltip-autocomplete > ul > li": {
        display: "flex",
        alignItems: "stretch",
        padding: "0 12px 0 0",
        minHeight: "26px",
        lineHeight: "26px",
        color: p.fg,
        transition: "background-color 75ms ease, color 75ms ease",
      },
      ".cm-tooltip-autocomplete > ul > li:hover:not([aria-selected])": {
        backgroundColor: p.tooltipHoverBg,
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: p.tooltipSelectedBg,
        color: p.tooltipSelectedFg,
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionLabel": {
        fontWeight: "600",
        color: p.tooltipSelectedFg,
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionMatchedText": {
        color: p.tooltipSelectedFg,
      },
      ".cm-tooltip.cm-completionInfo": {
        backgroundColor: p.tooltipBg,
        border: `1px solid ${p.tooltipBorder}`,
        color: p.fg,
        boxShadow: p.tooltipShadow,
        borderRadius: "3px",
        padding: "8px 12px",
        fontSize: "12px",
        lineHeight: "1.5",
      },
      ".cm-panels": {
        display: "none",
      },
    },
    { dark: isDark }
  );

  // Authentic Atom token mapping per theme
  const highlightStyle = HighlightStyle.define([
    {
      tag: [
        t.keyword,
        t.controlKeyword,
        t.definitionKeyword,
        t.moduleKeyword,
        t.modifier,
      ],
      color: p.keyword,
    },
    {
      tag: [t.variableName, t.definition(t.variableName)],
      color: p.variable,
    },
    {
      tag: [t.self, t.special(t.variableName)],
      color: p.variableSpecial,
      fontStyle: "italic",
    },
    {
      tag: [t.tagName, t.deleted, t.character, t.propertyName, t.macroName],
      color: p.tagAndAttrTag,
    },
    {
      tag: [t.function(t.definition(t.variableName)), t.definition(t.function(t.variableName))],
      color: p.function,
      fontWeight: "600",
    },
    {
      tag: [
        t.function(t.variableName),
        t.function(t.propertyName),
        t.labelName,
      ],
      color: p.function,
    },
    {
      tag: [t.attributeName],
      color: p.attribute,
    },
    {
      tag: [
        t.color,
        t.constant(t.name),
        t.standard(t.name),
        t.atom,
        t.bool,
        t.null,
        t.number,
      ],
      color: p.constant,
    },
    {
      tag: [
        t.punctuation,
        t.paren,
        t.squareBracket,
        t.brace,
        t.separator,
        t.derefOperator,
        t.definition(t.name),
      ],
      color: p.fg,
    },
    {
      tag: [t.definition(t.className)],
      color: p.typeAndClass,
      fontWeight: "600",
    },
    {
      tag: [t.typeName, t.className, t.changed, t.namespace],
      color: p.typeAndClass,
    },
    {
      tag: [t.meta, t.annotation],
      color: p.function,
      fontStyle: "italic",
    },
    {
      tag: [
        t.operator,
        t.operatorKeyword,
        t.arithmeticOperator,
        t.compareOperator,
        t.bitwiseOperator,
        t.updateOperator,
        t.definitionOperator,
        t.url,
        t.escape,
        t.regexp,
        t.special(t.string),
      ],
      color: p.operatorAndCyan,
    },
    {
      tag: [t.docComment],
      color: p.comment,
      fontStyle: "italic",
    },
    {
      tag: [t.comment, t.lineComment, t.blockComment],
      color: p.comment,
      fontStyle: "italic",
    },
    { tag: t.strong, fontWeight: "bold", color: p.constant },
    { tag: t.emphasis, fontStyle: "italic", color: p.keyword },
    { tag: t.strikethrough, textDecoration: "line-through" },
    { tag: t.link, color: p.operatorAndCyan, textDecoration: "underline" },
    { tag: t.heading, fontWeight: "bold", color: p.tagAndAttrTag },
    { tag: [t.processingInstruction, t.string, t.inserted], color: p.string },
    { tag: t.invalid, color: p.invalidFg, backgroundColor: p.invalidBg },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
}
