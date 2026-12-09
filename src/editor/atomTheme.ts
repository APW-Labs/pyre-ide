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
import { UiTheme } from "../types/atom";
import { pythonMemberCompletion } from "./atomAutocomplete";

export const ATOM_GRAMMARS = [
  "Plain Text",
  "Python",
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

export function getLanguageExtension(grammar: string): Extension[] {
  switch (grammar) {
    case "Python":
      return [
        python(),
        pythonLanguage.data.of({ autocomplete: pythonMemberCompletion }),
      ];
    case "Rust":
      return [rust()];
    case "TypeScript":
      return [javascript({ typescript: true })];
    case "TypeScript React":
      return [javascript({ typescript: true, jsx: true })];
    case "JavaScript":
      return [javascript()];
    case "JavaScript React":
      return [javascript({ jsx: true })];
    case "JSON":
      return [json()];
    case "CSS":
      return [css()];
    case "HTML":
      return [html()];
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
  gutterBorder: string;
  activeLine: string;
  activeGutter: string;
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
  searchSelected: string;
  indentGuide: string;
  chalky: string;
  coral: string;
  cyan: string;
  invalid: string;
  ivory: string;
  stone: string;
  malibu: string;
  sage: string;
  whiskey: string;
  violet: string;
}

const oneDarkPalette: AtomSyntaxPalette = {
  bg: "#282c34",
  fg: "#abb2bf",
  gutterBg: "#282c34",
  gutterFg: "#495162",
  gutterActiveFg: "#abb2bf",
  gutterBorder: "rgba(24, 26, 31, 0.35)",
  activeLine: "rgba(153, 187, 255, 0.04)",
  activeGutter: "rgba(153, 187, 255, 0.04)",
  selection: "#3e4451",
  selectionMatch: "rgba(171, 178, 191, 0.14)",
  cursor: "#528bff",
  matchingBracketBg: "rgba(82, 139, 255, 0.14)",
  matchingBracketBorder: "#528bff",
  foldPlaceholderBg: "#353b45",
  foldPlaceholderBorder: "#4b5263",
  tooltipBg: "#21252b",
  tooltipBorder: "#181a1f",
  tooltipSelectedBg: "#2c313a",
  tooltipSelectedFg: "#ffffff",
  tooltipHoverBg: "rgba(255, 255, 255, 0.04)",
  tooltipShadow: "0 8px 24px rgba(0, 0, 0, 0.52)",
  searchMatch: "rgba(229, 192, 123, 0.25)",
  searchSelected: "rgba(82, 139, 255, 0.35)",
  indentGuide: "rgba(171, 178, 191, 0.10)",
  chalky: "#e5c07b",
  coral: "#e06c75",
  cyan: "#56b6c2",
  invalid: "#ffffff",
  ivory: "#abb2bf",
  stone: "#5c6370",
  malibu: "#61afef",
  sage: "#98c379",
  whiskey: "#d19a66",
  violet: "#c678dd",
};

const atomDarkPalette: AtomSyntaxPalette = {
  bg: "#1d1f21",
  fg: "#c5c8c6",
  gutterBg: "#1d1f21",
  gutterFg: "#54585c",
  gutterActiveFg: "#c5c8c6",
  gutterBorder: "rgba(11, 12, 13, 0.45)",
  activeLine: "rgba(255, 255, 255, 0.035)",
  activeGutter: "rgba(255, 255, 255, 0.04)",
  selection: "#373b41",
  selectionMatch: "rgba(197, 200, 198, 0.14)",
  cursor: "#528bff",
  matchingBracketBg: "rgba(82, 139, 255, 0.15)",
  matchingBracketBorder: "#528bff",
  foldPlaceholderBg: "#282a2e",
  foldPlaceholderBorder: "#373b41",
  tooltipBg: "#161719",
  tooltipBorder: "#0b0c0d",
  tooltipSelectedBg: "#272a2e",
  tooltipSelectedFg: "#ffffff",
  tooltipHoverBg: "rgba(255, 255, 255, 0.04)",
  tooltipShadow: "0 10px 28px rgba(0, 0, 0, 0.65)",
  searchMatch: "rgba(240, 198, 116, 0.24)",
  searchSelected: "rgba(82, 139, 255, 0.35)",
  indentGuide: "rgba(197, 200, 198, 0.09)",
  chalky: "#f0c674",
  coral: "#cc6666",
  cyan: "#8abeb7",
  invalid: "#ffffff",
  ivory: "#c5c8c6",
  stone: "#75787b",
  malibu: "#81a2be",
  sage: "#b5bd68",
  whiskey: "#de935f",
  violet: "#b294bb",
};

const oneLightPalette: AtomSyntaxPalette = {
  bg: "#fafafa",
  fg: "#383a42",
  gutterBg: "#fafafa",
  gutterFg: "#9d9d9f",
  gutterActiveFg: "#383a42",
  gutterBorder: "rgba(219, 219, 220, 0.55)",
  activeLine: "rgba(56, 58, 66, 0.04)",
  activeGutter: "rgba(56, 58, 66, 0.05)",
  selection: "#e5e5e6",
  selectionMatch: "rgba(56, 58, 66, 0.10)",
  cursor: "#526fff",
  matchingBracketBg: "rgba(82, 111, 255, 0.12)",
  matchingBracketBorder: "#526fff",
  foldPlaceholderBg: "#eaeaeb",
  foldPlaceholderBorder: "#d0d0d2",
  tooltipBg: "#f2f2f3",
  tooltipBorder: "#d0d0d2",
  tooltipSelectedBg: "#e2e4e8",
  tooltipSelectedFg: "#121417",
  tooltipHoverBg: "rgba(0, 0, 0, 0.04)",
  tooltipShadow: "0 8px 22px rgba(0, 0, 0, 0.14)",
  searchMatch: "rgba(193, 132, 1, 0.2)",
  searchSelected: "rgba(82, 111, 255, 0.26)",
  indentGuide: "rgba(56, 58, 66, 0.10)",
  chalky: "#c18401",
  coral: "#e45649",
  cyan: "#0184bc",
  invalid: "#ffffff",
  ivory: "#383a42",
  stone: "#a0a1a7",
  malibu: "#4078f2",
  sage: "#50a14f",
  whiskey: "#986801",
  violet: "#a626a4",
};

export function createAtomEditorTheme(
  uiTheme: UiTheme,
  fontSize: number,
  fontFamily: string,
  lineHeight: number
): Extension {
  const p =
    uiTheme === "one-light"
      ? oneLightPalette
      : uiTheme === "atom-dark"
        ? atomDarkPalette
        : oneDarkPalette;
  const isDark = uiTheme !== "one-light";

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
        lineHeight: String(lineHeight),
        overflow: "auto",
      },
      ".cm-content": {
        caretColor: p.cursor,
        padding: "6px 0 40vh 0",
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
        borderRight: `1px solid ${p.gutterBorder}`,
        paddingRight: "4px",
        userSelect: "none",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        padding: "0 10px 0 14px",
        minWidth: "42px",
        color: p.gutterFg,
        fontVariantNumeric: "tabular-nums",
        transition: "color 120ms ease",
      },
      ".cm-activeLineGutter": {
        backgroundColor: p.activeGutter,
        color: p.gutterActiveFg,
        fontWeight: "500",
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 3px",
        color: p.gutterFg,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      },
      ".cm-foldPlaceholder": {
        backgroundColor: p.foldPlaceholderBg,
        border: `1px solid ${p.foldPlaceholderBorder}`,
        color: p.fg,
        borderRadius: "3px",
        padding: "0 5px",
        margin: "0 2px",
        fontSize: "0.85em",
      },
      ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
        backgroundColor: p.matchingBracketBg,
        borderBottom: `1px solid ${p.matchingBracketBorder}`,
        outline: "none",
        borderRadius: "1px",
      },
      ".cm-selectionMatch": {
        backgroundColor: p.selectionMatch,
        borderRadius: "2px",
      },
      ".cm-searchMatch": {
        backgroundColor: p.searchMatch,
        outline: "1px solid rgba(229, 192, 123, 0.55)",
        borderRadius: "2px",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: p.searchSelected,
        outline: `1px solid ${p.cursor}`,
      },
      ".cm-tooltip": {
        border: `1px solid ${p.tooltipBorder}`,
        backgroundColor: p.tooltipBg,
        color: p.fg,
        borderRadius: "4px",
        boxShadow: p.tooltipShadow,
      },
      ".cm-tooltip.cm-tooltip-autocomplete": {
        overflow: "hidden",
        border: `1px solid ${p.tooltipBorder}`,
        backgroundColor: p.tooltipBg,
        boxShadow: p.tooltipShadow,
        borderRadius: "4px",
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
        borderRadius: "4px",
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

  // Authentic Atom One Dark / Atom Dark / One Light token mapping
  const highlightStyle = HighlightStyle.define([
    {
      tag: [
        t.keyword,
        t.controlKeyword,
        t.definitionKeyword,
        t.moduleKeyword,
        t.modifier,
      ],
      color: p.violet,
    },
    {
      tag: [t.variableName, t.definition(t.variableName)],
      color: p.ivory,
    },
    {
      tag: [
        t.tagName,
        t.deleted,
        t.character,
        t.propertyName,
        t.macroName,
        t.self,
      ],
      color: p.coral,
    },
    {
      tag: [
        t.function(t.variableName),
        t.function(t.definition(t.variableName)),
        t.function(t.propertyName),
        t.labelName,
      ],
      color: p.malibu,
    },
    {
      tag: [
        t.color,
        t.constant(t.name),
        t.standard(t.name),
        t.attributeName,
        t.atom,
        t.bool,
        t.null,
        t.number,
        t.special(t.variableName),
      ],
      color: p.whiskey,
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
      color: p.ivory,
    },
    {
      tag: [t.typeName, t.className, t.definition(t.className), t.changed, t.namespace],
      color: p.chalky,
    },
    {
      tag: [t.meta, t.annotation],
      color: p.malibu,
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
      color: p.cyan,
    },
    {
      tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
      color: p.stone,
      fontStyle: "italic",
    },
    { tag: t.strong, fontWeight: "bold" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.strikethrough, textDecoration: "line-through" },
    { tag: t.link, color: p.cyan, textDecoration: "underline" },
    { tag: t.heading, fontWeight: "bold", color: p.coral },
    { tag: [t.processingInstruction, t.string, t.inserted], color: p.sage },
    { tag: t.invalid, color: p.invalid, backgroundColor: "#e05252" },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
}
