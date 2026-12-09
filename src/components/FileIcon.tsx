import React from "react";
import {
  File,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Settings,
  Terminal,
  Palette,
  Globe,
  Sparkles,
} from "lucide-react";

interface FileIconProps {
  name: string;
  isDir?: boolean;
  isOpen?: boolean;
  kind?: "welcome" | "settings" | "file" | "untitled";
  size?: number;
}

export const FileIcon: React.FC<FileIconProps> = ({
  name,
  isDir = false,
  isOpen = false,
  kind = "file",
  size = 14,
}) => {
  if (kind === "welcome") {
    return <Sparkles size={size} color="#528bff" style={{ flexShrink: 0 }} />;
  }
  if (kind === "settings") {
    return <Settings size={size} color="#9da5b4" style={{ flexShrink: 0 }} />;
  }
  if (isDir) {
    return isOpen ? (
      <FolderOpen size={size} color="#9da5b4" style={{ flexShrink: 0 }} />
    ) : (
      <Folder size={size} color="#7f848e" style={{ flexShrink: 0 }} />
    );
  }

  const lower = name.toLowerCase();

  if (lower.endsWith(".py") || lower.endsWith(".pyw")) {
    return <FileCode2 size={size} color="#61afef" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".rs")) {
    return <FileCode2 size={size} color="#d19a66" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) {
    return <FileCode2 size={size} color="#528bff" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs")) {
    return <FileCode2 size={size} color="#e5c07b" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".json") || lower.endsWith(".toml") || lower.endsWith(".yaml") || lower.endsWith(".yml")) {
    return <FileJson size={size} color="#98c379" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".css") || lower.endsWith(".scss") || lower.endsWith(".less")) {
    return <Palette size={size} color="#c678dd" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".html") || lower.endsWith(".svg")) {
    return <Globe size={size} color="#e06c75" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh")) {
    return <Terminal size={size} color="#56b6c2" style={{ flexShrink: 0 }} />;
  }
  if (lower.endsWith(".md") || lower.endsWith(".txt") || lower.endsWith(".log")) {
    return <FileText size={size} color="#9da5b4" style={{ flexShrink: 0 }} />;
  }

  return <File size={size} color="#7f848e" style={{ flexShrink: 0 }} />;
};
