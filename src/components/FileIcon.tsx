import React from "react";
import { Octicon, OcticonName } from "./Octicon";

interface FileIconProps {
  name: string;
  isDir?: boolean;
  isRoot?: boolean;
  isOpen?: boolean;
  kind?: "welcome" | "settings" | "about" | "file" | "untitled";
  size?: number;
}

export const FileIcon: React.FC<FileIconProps> = ({
  name,
  isDir = false,
  isRoot = false,
  isOpen = false,
  kind = "file",
  size = 16,
}) => {
  if (kind === "welcome") {
    return <Octicon name="octoface" size={size} color="var(--accent-only-text-color)" />;
  }
  if (kind === "settings") {
    return <Octicon name="gear" size={size} color="var(--text-color)" />;
  }
  if (kind === "about") {
    return <Octicon name="info" size={size} color="var(--accent-only-text-color)" />;
  }
  if (isRoot) {
    return <Octicon name="repo" size={size} color="var(--text-color-highlight)" />;
  }
  if (isDir) {
    return (
      <Octicon
        name="file-directory"
        size={size}
        color={isOpen ? "var(--text-color-highlight)" : "var(--text-color)"}
      />
    );
  }

  const lower = name.toLowerCase();
  let iconName: OcticonName = "file-text";
  let color: string | undefined;

  if (lower.endsWith(".py") || lower.endsWith(".pyw") || lower.endsWith(".pyi")) {
    iconName = "file-code";
    color = "#61afef";
  } else if (lower.endsWith(".rs")) {
    iconName = "file-code";
    color = "#d19a66";
  } else if (lower.endsWith(".ts") || lower.endsWith(".tsx")) {
    iconName = "file-code";
    color = "#528bff";
  } else if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    iconName = "file-code";
    color = "#e5c07b";
  } else if (lower.endsWith(".json") || lower.endsWith(".toml") || lower.endsWith(".yaml") || lower.endsWith(".yml")) {
    iconName = "file-code";
    color = "#98c379";
  } else if (lower.endsWith(".css") || lower.endsWith(".scss") || lower.endsWith(".less")) {
    iconName = "file-code";
    color = "#c678dd";
  } else if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".xml")) {
    iconName = "file-code";
    color = "#e06c75";
  } else if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh")) {
    iconName = "terminal";
    color = "#56b6c2";
  } else if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    iconName = "markdown";
    color = "var(--text-color)";
  } else if (
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".gif") ||
    lower.endsWith(".svg") ||
    lower.endsWith(".ico") ||
    lower.endsWith(".webp")
  ) {
    iconName = "file-media";
    color = "#c678dd";
  } else if (lower.endsWith(".pdf")) {
    iconName = "file-pdf";
    color = "#e06c75";
  } else if (
    lower.endsWith(".zip") ||
    lower.endsWith(".tar") ||
    lower.endsWith(".gz") ||
    lower.endsWith(".7z")
  ) {
    iconName = "file-zip";
    color = "#d19a66";
  } else if (lower.endsWith(".lock") || lower.endsWith(".bin") || lower.endsWith(".exe")) {
    iconName = "file-binary";
    color = "var(--text-color-subtle)";
  } else if (lower.endsWith(".txt") || lower.endsWith(".log") || lower === "license" || lower === "license.md") {
    iconName = "file-text";
    color = "var(--text-color)";
  } else {
    iconName = "file-text";
    color = "var(--text-color)";
  }

  return <Octicon name={iconName} size={size} color={color} />;
};
