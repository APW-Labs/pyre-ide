import { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { UiTheme } from "../types/atom";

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
      return [python()];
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

const oneDarkPalette = {
  bg: "#282c34",
  fg: "#abb2bf",
  gutterBg: "#282c34",
  gutterFg: "#495162",
  gutterActiveFg: "#abb2bf",
  activeLine: "rgba(153, 187, 255, 0.04)",
  activeGutter: "rgba(153, 187, 255, 0.04)",
  selection: "#3e4451",
  cursor: "#528bff",
  matchingBracketBg: "rgba(82, 139, 255, 0.18)",
  matchingBracketBorder: "#528bff",
  foldPlaceholderBg: "#353b45",
  tooltipBg: "#21252b",
  tooltipBorder: "#181a1f",
  searchMatch: "rgba(229, 192, 123, 0.25)",
  searchSelected: "rgba(82, 139, 255, 0.35)",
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

const oneLightPalette = {
  bg: "#fafafa",
  fg: "#383a42",
  gutterBg: "#fafafa",
  gutterFg: "#9d9d9f",
  gutterActiveFg: "#383a42",
  activeLine: "rgba(56, 58, 66, 0.04)",
  activeGutter: "rgba(56, 58, 66, 0.04)",
  selection: "#e5e5e6",
  cursor: "#526fff",
  matchingBracketBg: "rgba(82, 111, 255, 0.14)",
  matchingBracketBorder: "#526fff",
  foldPlaceholderBg: "#eaeaeb",
  tooltipBg: "#eaeaeb",
  tooltipBorder: "#dbdbdc",
  searchMatch: "rgba(193, 132, 1, 0.2)",
  searchSelected: "rgba(82, 111, 255, 0.28)",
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
  const p = uiTheme === "one-light" ? oneLightPalette : oneDarkPalette;
  const isDark = uiTheme !== "one-light";

  const editorTheme = EditorView.theme(
    {
      "&": {
        color: p.fg,
        backgroundColor: p.bg,
        height: "100%",
        fontSize: `${fontSize}px`,
        fontFamily,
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
        paddingRight: "6px",
        userSelect: "none",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        padding: "0 10px 0 14px",
        minWidth: "42px",
        color: p.gutterFg,
      },
      ".cm-activeLineGutter": {
        backgroundColor: p.activeGutter,
        color: p.gutterActiveFg,
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 4px",
        color: p.gutterFg,
      },
      ".cm-foldPlaceholder": {
        backgroundColor: p.foldPlaceholderBg,
        border: "none",
        color: p.fg,
        borderRadius: "3px",
        padding: "0 4px",
      },
      ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
        backgroundColor: p.matchingBracketBg,
        outline: `1px solid ${p.matchingBracketBorder}`,
      },
      ".cm-selectionMatch": {
        backgroundColor: "rgba(171, 178, 191, 0.14)",
      },
      ".cm-searchMatch": {
        backgroundColor: p.searchMatch,
        outline: "1px solid rgba(229, 192, 123, 0.55)",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: p.searchSelected,
        outline: `1px solid ${p.cursor}`,
      },
      ".cm-tooltip": {
        border: `1px solid ${p.tooltipBorder}`,
        backgroundColor: p.tooltipBg,
        color: p.fg,
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: "#2c313a",
        color: "#d7dae0",
      },
      ".cm-panels": {
        display: "none",
      },
    },
    { dark: isDark }
  );

  const highlightStyle = HighlightStyle.define([
    { tag: t.keyword, color: p.violet },
    {
      tag: [t.name, t.deleted, t.character, t.propertyName, t.macroName],
      color: p.coral,
    },
    { tag: [t.function(t.variableName), t.labelName], color: p.malibu },
    { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: p.whiskey },
    { tag: [t.definition(t.name), t.separator], color: p.ivory },
    {
      tag: [
        t.typeName,
        t.className,
        t.number,
        t.changed,
        t.annotation,
        t.modifier,
        t.self,
        t.namespace,
      ],
      color: p.chalky,
    },
    {
      tag: [
        t.operator,
        t.operatorKeyword,
        t.url,
        t.escape,
        t.regexp,
        t.link,
        t.special(t.string),
      ],
      color: p.cyan,
    },
    { tag: [t.meta, t.comment], color: p.stone, fontStyle: "italic" },
    { tag: t.strong, fontWeight: "bold" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.strikethrough, textDecoration: "line-through" },
    { tag: t.link, color: p.stone, textDecoration: "underline" },
    { tag: t.heading, fontWeight: "bold", color: p.coral },
    { tag: [t.atom, t.bool, t.special(t.variableName)], color: p.whiskey },
    { tag: [t.processingInstruction, t.string, t.inserted], color: p.sage },
    { tag: t.invalid, color: p.invalid, backgroundColor: "#e05252" },
  ]);

  return [editorTheme, syntaxHighlighting(highlightStyle)];
}
