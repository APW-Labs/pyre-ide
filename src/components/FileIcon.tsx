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

const Badge: React.FC<{
  size: number;
  bg: string;
  fg: string;
  text: string;
  fontSize?: number;
  radius?: number;
}> = ({ size, bg, fg, text, fontSize = 7.4, radius = 3 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    style={{ flexShrink: 0, display: "block" }}
    aria-hidden="true"
  >
    <rect x="1" y="1" width="14" height="14" rx={radius} fill={bg} />
    <text
      x="8"
      y="10.8"
      textAnchor="middle"
      fill={fg}
      fontSize={fontSize}
      fontWeight="800"
      fontFamily="system-ui, -apple-system, sans-serif"
      letterSpacing="-0.4"
    >
      {text}
    </text>
  </svg>
);

const PythonLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    style={{ flexShrink: 0, display: "block" }}
    aria-hidden="true"
  >
    {/* Top-left blue python */}
    <path
      d="M7.9 1.3c-3 0-2.8 1.3-2.8 1.3v1.4h2.9v.5H3.9S2 4.3 2 7.3s1.7 2.9 1.7 2.9h1V8.8s-.1-1.7 1.7-1.7h2.8s1.6 0 1.6-1.5V3.1s.2-1.8-2.9-1.8zm-1.6 1a.52.52 0 1 1 0 1.04.52.52 0 0 1 0-1.04z"
      fill="#3776AB"
    />
    {/* Bottom-right yellow python */}
    <path
      d="M8.1 14.7c3 0 2.8-1.3 2.8-1.3V12H8v-.5h4.1s1.9.2 1.9-2.8-1.7-2.9-1.7-2.9h-1v1.4s.1 1.7-1.7 1.7H6.8s-1.6 0-1.6 1.5v2.5s-.2 1.8 2.9 1.8zm1.6-1a.52.52 0 1 1 0-1.04.52.52 0 0 1 0 1.04z"
      fill="#FFD43B"
    />
  </svg>
);

const JavaLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    style={{ flexShrink: 0, display: "block" }}
    aria-hidden="true"
  >
    {/* Steam */}
    <path
      d="M7.3 1.4c.9 1-.9 1.8-.3 2.9M9.6 1.9c.7.8-.8 1.5-.2 2.4"
      stroke="#E76F00"
      strokeWidth="1.2"
      strokeLinecap="round"
      fill="none"
    />
    {/* Cup */}
    <path
      d="M4 6.5h6.5v3.2a2.8 2.8 0 0 1-2.8 2.8H6.8A2.8 2.8 0 0 1 4 9.7V6.5z"
      fill="#5382A1"
    />
    {/* Handle */}
    <path
      d="M10.5 7.2h1.2a1.3 1.3 0 0 1 0 2.6h-1.2"
      stroke="#5382A1"
      strokeWidth="1.2"
      fill="none"
    />
    {/* Saucer */}
    <path
      d="M2.6 13.8c2.6.7 8.2.7 10.8 0"
      stroke="#E76F00"
      strokeWidth="1.35"
      strokeLinecap="round"
      fill="none"
    />
  </svg>
);

const KotlinLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    style={{ flexShrink: 0, display: "block" }}
    aria-hidden="true"
  >
    <polygon points="2,2 8.2,2 2,8.5" fill="#0095D5" />
    <polygon points="8.2,2 14,2 2,14 2,8.5" fill="#7F52FF" />
    <polygon points="8,8 14,14 2,14" fill="#E44857" />
  </svg>
);

const RustLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    style={{ flexShrink: 0, display: "block" }}
    aria-hidden="true"
  >
    <circle cx="8" cy="8" r="5.6" fill="none" stroke="#CE422B" strokeWidth="1.8" strokeDasharray="2.4 1.2" />
    <text
      x="8"
      y="10.6"
      textAnchor="middle"
      fill="#DEA584"
      fontSize="7.6"
      fontWeight="800"
      fontFamily="system-ui, sans-serif"
    >
      R
    </text>
  </svg>
);

const HtmlLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{ flexShrink: 0, display: "block" }} aria-hidden="true">
    <path
      d="M5.6 4.5L2.2 8l3.4 3.5M10.4 4.5L13.8 8l-3.4 3.5"
      stroke="#E34F26"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
    <path d="M8.8 3.6l-1.6 8.8" stroke="#F16529" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

const CssLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{ flexShrink: 0, display: "block" }} aria-hidden="true">
    <path
      d="M6.4 3.2L4.8 12.8M11.2 3.2L9.6 12.8M3 6.2h10.5M2.5 9.8H13"
      stroke="#42A5F5"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

const JsonLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{ flexShrink: 0, display: "block" }} aria-hidden="true">
    <text
      x="8"
      y="11.6"
      textAnchor="middle"
      fill="#CBCB41"
      fontSize="11"
      fontWeight="800"
      fontFamily="var(--atom-mono-font), monospace"
    >
      {"{}"}
    </text>
  </svg>
);

const MarkdownLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{ flexShrink: 0, display: "block" }} aria-hidden="true">
    <rect x="1" y="2.8" width="14" height="10.4" rx="2" fill="none" stroke="#90A4AE" strokeWidth="1.2" />
    <path
      d="M3.4 10.6V5.4l2 2.5 2-2.5v5.2M11 5.4v4.7m-1.5-1.4L11 10.4l1.5-1.7"
      stroke="#90A4AE"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  </svg>
);

const GitLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{ flexShrink: 0, display: "block" }} aria-hidden="true">
    <rect
      x="2.6"
      y="2.6"
      width="10.8"
      height="10.8"
      rx="2"
      transform="rotate(45 8 8)"
      fill="#F05032"
    />
    <circle cx="6.2" cy="6.2" r="1.2" fill="#fff" />
    <circle cx="10.2" cy="8" r="1.2" fill="#fff" />
    <circle cx="6.2" cy="10.2" r="1.2" fill="#fff" />
    <path d="M6.2 6.2v4M6.2 6.2L10.2 8" stroke="#fff" strokeWidth="1.2" />
  </svg>
);

const SqlLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{ flexShrink: 0, display: "block" }} aria-hidden="true">
    <ellipse cx="8" cy="4.2" rx="4.8" ry="1.8" fill="none" stroke="#E5C07B" strokeWidth="1.3" />
    <path
      d="M3.2 4.2v7.6c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8V4.2M3.2 8c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8"
      fill="none"
      stroke="#E5C07B"
      strokeWidth="1.3"
    />
  </svg>
);

const ShellLogo: React.FC<{ size: number }> = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{ flexShrink: 0, display: "block" }} aria-hidden="true">
    <rect x="1.2" y="2.2" width="13.6" height="11.6" rx="2.2" fill="#2B3A42" stroke="#4EAA25" strokeWidth="1.1" />
    <path d="M4.2 5.8L7 8 4.2 10.2" stroke="#89E051" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <path d="M8.2 10.4h3.5" stroke="#89E051" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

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

  const lower = name.toLowerCase();

  if (isDir) {
    const dirColor =
      lower === ".venv" || lower === "venv" || lower === "env"
        ? "#61afef"
        : lower === ".git"
          ? "#f05032"
          : lower === "src" || lower === "src-tauri"
            ? "#98c379"
            : isOpen
              ? "var(--text-color-highlight)"
              : "var(--text-color)";
    return <Octicon name="file-directory" size={size} color={dirColor} />;
  }

  // Exact filenames
  if (lower === "requirements.txt" || lower === "pyproject.toml" || lower === "pyvenv.cfg") {
    return <PythonLogo size={size} />;
  }
  if (lower === "cargo.toml" || lower === "cargo.lock") {
    return <RustLogo size={size} />;
  }
  if (lower.startsWith(".git")) {
    return <GitLogo size={size} />;
  }
  if (lower === "dockerfile" || lower.startsWith("docker-compose")) {
    return <Badge size={size} bg="#2496ED" fg="#ffffff" text="DK" fontSize={7.2} />;
  }
  if (lower === "package.json" || lower === "tsconfig.json") {
    return <JsonLogo size={size} />;
  }

  // Language extensions
  if (lower.endsWith(".py") || lower.endsWith(".pyw") || lower.endsWith(".pyi") || lower.endsWith(".pyx") || lower.endsWith(".pyc")) {
    return <PythonLogo size={size} />;
  }
  if (lower.endsWith(".java") || lower.endsWith(".jar") || lower.endsWith(".class")) {
    return <JavaLogo size={size} />;
  }
  if (lower.endsWith(".kt") || lower.endsWith(".kts")) {
    return <KotlinLogo size={size} />;
  }
  if (lower.endsWith(".rs")) {
    return <RustLogo size={size} />;
  }
  if (lower.endsWith(".tsx")) {
    return <Badge size={size} bg="#0284C7" fg="#ffffff" text="TX" fontSize={7.2} />;
  }
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) {
    return <Badge size={size} bg="#3178C6" fg="#ffffff" text="TS" fontSize={7.4} />;
  }
  if (lower.endsWith(".jsx")) {
    return <Badge size={size} bg="#E5A50A" fg="#1E1E1E" text="JX" fontSize={7.2} />;
  }
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return <Badge size={size} bg="#F7DF1E" fg="#1E1E1E" text="JS" fontSize={7.4} />;
  }
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx") || lower.endsWith(".hpp")) {
    return <Badge size={size} bg="#00599C" fg="#ffffff" text="C+" fontSize={7.0} />;
  }
  if (lower.endsWith(".c") || lower.endsWith(".h")) {
    return <Badge size={size} bg="#5C6BC0" fg="#ffffff" text="C" fontSize={8.6} />;
  }
  if (lower.endsWith(".go")) {
    return <Badge size={size} bg="#00ADD8" fg="#ffffff" text="GO" fontSize={7.0} />;
  }
  if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".xml") || lower.endsWith(".gradle")) {
    return <HtmlLogo size={size} />;
  }
  if (lower.endsWith(".css")) {
    return <CssLogo size={size} />;
  }
  if (lower.endsWith(".scss") || lower.endsWith(".sass") || lower.endsWith(".less")) {
    return <Badge size={size} bg="#CF649A" fg="#ffffff" text="CS" fontSize={7.0} />;
  }
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) {
    return <JsonLogo size={size} />;
  }
  if (lower.endsWith(".toml") || lower.endsWith(".yaml") || lower.endsWith(".yml") || lower.endsWith(".ini") || lower.endsWith(".cfg") || lower.endsWith(".env")) {
    return <Octicon name="settings" size={size} color="#a78bfa" />;
  }
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    return <MarkdownLogo size={size} />;
  }
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh") || lower.endsWith(".fish")) {
    return <ShellLogo size={size} />;
  }
  if (lower.endsWith(".sql") || lower.endsWith(".sqlite") || lower.endsWith(".db")) {
    return <SqlLogo size={size} />;
  }

  let iconName: OcticonName = "file-text";
  let color: string | undefined;

  if (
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
  } else {
    iconName = "file-text";
    color = "var(--text-color)";
  }

  return <Octicon name={iconName} size={size} color={color} />;
};
