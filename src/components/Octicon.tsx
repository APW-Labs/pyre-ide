import React from "react";

/**
 * Exact UTF glyph mappings from Atom's static/variables/octicon-utf-codes.less
 * backed by Atom's octicons.woff & atomicons.woff fonts.
 */
export const OCTICON_GLYPHS = {
  // Atomicons (private)
  "type-array": "\ue900",
  "type-boolean": "\ue901",
  "type-class": "\ue902",
  "type-constant": "\ue903",
  "type-constructor": "\ue904",
  "type-enum": "\ue905",
  "type-field": "\ue906",
  "type-file": "\ue907",
  "type-function": "\ue908",
  "type-interface": "\ue909",
  "type-method": "\ue90a",
  "type-module": "\ue90b",
  "type-namespace": "\ue90c",
  "type-number": "\ue90d",
  "type-package": "\ue90e",
  "type-property": "\ue90f",
  "type-string": "\ue910",
  "type-variable": "\ue911",

  // Octicons
  alert: "\uf02d",
  "arrow-down": "\uf03f",
  "arrow-left": "\uf040",
  "arrow-right": "\uf03e",
  "arrow-up": "\uf03d",
  beaker: "\uf0dd",
  bell: "\uf0de",
  book: "\uf007",
  bug: "\uf091",
  check: "\uf03a",
  checklist: "\uf076",
  "chevron-down": "\uf0a3",
  "chevron-left": "\uf0a4",
  "chevron-right": "\uf078",
  "chevron-up": "\uf0a2",
  clippy: "\uf035",
  clock: "\uf046",
  code: "\uf05f",
  "color-mode": "\uf0d1",
  dash: "\uf0ca",
  database: "\uf096",
  diff: "\uf04d",
  "diff-added": "\uf06b",
  "diff-ignored": "\uf099",
  "diff-modified": "\uf06d",
  "diff-removed": "\uf06c",
  "diff-renamed": "\uf06e",
  ellipsis: "\uf09a",
  eye: "\uf04e",
  file: "\uf102",
  "file-add": "\uf05d",
  "file-binary": "\uf094",
  "file-code": "\uf010",
  "file-directory": "\uf016",
  "file-directory-create": "\uf05d",
  "file-media": "\uf012",
  "file-pdf": "\uf014",
  "file-submodule": "\uf017",
  "file-symlink-directory": "\uf0b1",
  "file-symlink-file": "\uf0b0",
  "file-text": "\uf011",
  "file-zip": "\uf013",
  flame: "\uf0d2",
  fold: "\uf0cc",
  gear: "\uf02f",
  "git-branch": "\uf020",
  "git-commit": "\uf01f",
  "git-compare": "\uf0ac",
  "git-merge": "\uf023",
  "git-pull-request": "\uf009",
  globe: "\uf0b6",
  heart: "\u2665",
  history: "\uf07e",
  home: "\uf08d",
  hubot: "\uf09d",
  info: "\uf059",
  keyboard: "\uf00d",
  "light-bulb": "\uf000",
  link: "\uf05c",
  "link-external": "\uf07f",
  "list-unordered": "\uf061",
  lock: "\uf06a",
  "logo-github": "\uf092",
  "mark-github": "\uf00a",
  markdown: "\uf0c9",
  octoface: "\uf008",
  package: "\uf0c4",
  paintcan: "\uf0d1",
  pencil: "\uf058",
  pin: "\uf041",
  "playback-play": "\uf05a",
  plug: "\uf0d4",
  plus: "\uf05d",
  "plus-small": "\uf104",
  "primitive-dot": "\uf052",
  "primitive-square": "\uf053",
  puzzle: "\uf0d4",
  question: "\uf02c",
  "radio-tower": "\uf030",
  "remove-close": "\uf081",
  repo: "\uf001",
  "repo-clone": "\uf04c",
  rocket: "\uf033",
  search: "\uf02e",
  server: "\uf097",
  settings: "\uf07c",
  split: "\uf024",
  squirrel: "\uf0b2",
  star: "\uf02a",
  stop: "\uf08f",
  sync: "\uf087",
  tag: "\uf015",
  terminal: "\uf0c8",
  tools: "\uf031",
  trashcan: "\uf0d0",
  "triangle-down": "\uf05b",
  "triangle-left": "\uf044",
  "triangle-right": "\uf05a",
  "triangle-up": "\uf0aa",
  unfold: "\uf039",
  verified: "\uf0e6",
  x: "\uf081",
  zap: "\u26a1",
} as const;

export type OcticonName = keyof typeof OCTICON_GLYPHS;

interface OcticonProps {
  name: OcticonName;
  size?: number;
  className?: string;
  color?: string;
  title?: string;
  style?: React.CSSProperties;
}

export const Octicon: React.FC<OcticonProps> = ({
  name,
  size = 16,
  className = "",
  color,
  title,
  style,
}) => {
  const isAtomicon = name.startsWith("type-");
  return (
    <span
      className={`atom-octicon ${isAtomicon ? "atom-atomicon" : ""} ${className}`.trim()}
      aria-hidden="true"
      title={title}
      style={{
        fontSize: `${size}px`,
        color,
        ...style,
      }}
    >
      {OCTICON_GLYPHS[name]}
    </span>
  );
};
