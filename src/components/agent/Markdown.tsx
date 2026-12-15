import React from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\))/g;

function renderInline(text: string, keyBase: string): React.ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const key = `${keyBase}-${i}`;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 1) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 3) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part);
    if (link) {
      return (
        <a
          key={key}
          href={link[2]}
          onClick={(e) => {
            e.preventDefault();
            void openUrl(link[2]);
          }}
        >
          {link[1]}
        </a>
      );
    }
    return part;
  });
}

function renderBlock(block: string, key: string): React.ReactNode {
  const lines = block.split("\n");
  const heading = /^(#{1,4})\s+(.*)$/.exec(lines[0]);
  if (heading && lines.length === 1) {
    return (
      <div key={key} className={`pyre-md-h pyre-md-h${heading[1].length}`}>
        {renderInline(heading[2], key)}
      </div>
    );
  }
  if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) {
    const ordered = /^\s*\d+\./.test(lines[0]);
    const items = lines.map((l, i) => (
      <li key={`${key}-${i}`}>{renderInline(l.replace(/^\s*([-*]|\d+\.)\s+/, ""), `${key}-${i}`)}</li>
    ));
    return ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>;
  }
  return (
    <p key={key}>
      {lines.map((l, i) => (
        <React.Fragment key={`${key}-${i}`}>
          {i > 0 && <br />}
          {renderInline(l, `${key}-${i}`)}
        </React.Fragment>
      ))}
    </p>
  );
}

export const Markdown: React.FC<{ text: string }> = ({ text }) => {
  const nodes: React.ReactNode[] = [];
  const parts = text.split(/^```/m);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const newline = part.indexOf("\n");
      const lang = newline === -1 ? "" : part.slice(0, newline).trim();
      const code = newline === -1 ? part : part.slice(newline + 1);
      nodes.push(
        <pre key={`code-${i}`} className="pyre-md-code" data-lang={lang || undefined}>
          <code>{code.replace(/\n$/, "")}</code>
        </pre>
      );
      return;
    }
    part
      .split(/\n{2,}/)
      .map((b) => b.replace(/^\n+|\n+$/g, ""))
      .filter(Boolean)
      .forEach((block, j) => nodes.push(renderBlock(block, `b-${i}-${j}`)));
  });
  return <div className="pyre-md">{nodes}</div>;
};
