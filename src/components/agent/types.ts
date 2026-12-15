export type ProviderKind = "anthropic" | "openai";
export type PermissionMode = "off" | "ask" | "auto";

export interface AgentProfile {
  id: string;
  name: string;
  provider: ProviderKind;
  base_url: string;
  model: string;
  max_tokens: number;
  has_key: boolean;
  context_window: number;
  models: ModelInfo[];
  thinking: boolean;
  thinking_budget: number;
  reasoning_effort: string;
  price_input: number;
  price_output: number;
}

export interface ModelInfo {
  id: string;
  context_window: number | null;
  price_input?: number | null;
  price_output?: number | null;
}

export interface McpServer {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
}

export interface McpStatus {
  name: string;
  enabled: boolean;
  running: boolean;
  tools: string[];
  error: string | null;
}

export interface FileChange {
  path: string;
  status: "added" | "modified" | "deleted";
  additions: number;
  deletions: number;
  diff: string;
}

export interface ImageAttachment {
  media_type: string;
  data: string;
}

export interface EditorContext {
  path: string | null;
  line: number | null;
  selection: string | null;
}

export interface Todo {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

export interface SessionSummary {
  id: string;
  title: string;
  updated: number;
  turns: number;
}

export interface SessionView {
  id: string;
  title: string;
  transcript: ChatItem[];
  todos: Todo[];
  context_tokens: number;
  context_window: number;
  cost: number;
  running: boolean;
}

export interface AgentConfig {
  profiles: AgentProfile[];
  active_profile: string | null;
  permissions: {
    edit: PermissionMode;
    terminal: PermissionMode;
    web: PermissionMode;
    mcp: PermissionMode;
    allowed_commands: string[];
  };
  global_instructions: string;
  max_steps: number;
  mcp_servers: McpServer[];
}

export interface InstructionFiles {
  project: string | null;
  project_candidate: string;
  global: string;
  global_exists: boolean;
}

export type AgentEvent =
  | { type: "text"; session: string; delta: string }
  | { type: "thinking"; session: string; delta: string }
  | { type: "status"; session: string; message: string }
  | { type: "tool_start"; session: string; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_output"; session: string; id: string; chunk: string }
  | {
      type: "approval";
      session: string;
      id: string;
      name: string;
      input: Record<string, unknown>;
      suggestion: string | null;
    }
  | { type: "tool_end"; session: string; id: string; output: string; is_error: boolean }
  | { type: "file_changed"; session: string; path: string }
  | { type: "workspace_changed"; session: string }
  | { type: "todos"; session: string; todos: Todo[] }
  | { type: "context"; session: string; used: number; window: number; output_tokens: number; cost: number }
  | { type: "compacting"; session: string }
  | { type: "compacted"; session: string; summary: string }
  | { type: "title"; session: string; title: string }
  | { type: "done"; session: string; stop_reason: string | null }
  | { type: "error"; session: string; message: string };

export type ToolStatus = "running" | "approval" | "done" | "error";

export type ChatItem =
  | { kind: "user"; text: string; turn?: number; images?: string[] }
  | { kind: "compacted"; summary: string }
  | { kind: "assistant"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "error"; text: string }
  | {
      kind: "tool";
      id: string;
      name: string;
      input: Record<string, unknown>;
      status: ToolStatus;
      output?: string | null;
      live?: string;
      approvalId?: string;
      suggestion?: string | null;
    };

export const PROVIDER_PRESETS: { label: string; provider: ProviderKind; base_url: string; model: string }[] = [
  { label: "Anthropic", provider: "anthropic", base_url: "https://api.anthropic.com", model: "claude-sonnet-5-5" },
  { label: "OpenAI", provider: "openai", base_url: "https://api.openai.com/v1", model: "" },
  { label: "OpenRouter", provider: "openai", base_url: "https://openrouter.ai/api/v1", model: "" },
  { label: "Google Gemini", provider: "openai", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "" },
  { label: "Groq", provider: "openai", base_url: "https://api.groq.com/openai/v1", model: "" },
  { label: "DeepSeek", provider: "openai", base_url: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { label: "Ollama (local)", provider: "openai", base_url: "http://localhost:11434/v1", model: "" },
  { label: "LM Studio (local)", provider: "openai", base_url: "http://localhost:1234/v1", model: "" },
];

export type ModePreset = "read-only" | "ask" | "auto-edit" | "full-auto" | "custom";

export const MODE_PRESETS: { value: ModePreset; label: string; edit: PermissionMode; terminal: PermissionMode }[] = [
  { value: "read-only", label: "Read-only", edit: "off", terminal: "off" },
  { value: "ask", label: "Ask every time", edit: "ask", terminal: "ask" },
  { value: "auto-edit", label: "Auto edits", edit: "auto", terminal: "ask" },
  { value: "full-auto", label: "Full auto", edit: "auto", terminal: "auto" },
];

export function presetOf(permissions: Pick<AgentConfig["permissions"], "edit" | "terminal">): ModePreset {
  const hit = MODE_PRESETS.find((p) => p.edit === permissions.edit && p.terminal === permissions.terminal);
  return hit ? hit.value : "custom";
}

export function contextWindowOf(profile: AgentProfile | null): number {
  if (!profile) return 0;
  if (profile.context_window > 0) return profile.context_window;
  const listed = profile.models?.find((m) => m.id === profile.model)?.context_window;
  if (listed) return listed;
  const m = profile.model.toLowerCase();
  const table: [string, number][] = [
    ["claude", 200_000],
    ["gpt-4.1", 1_047_576],
    ["gpt-5", 400_000],
    ["gpt-4o", 128_000],
    ["o1", 200_000],
    ["o3", 200_000],
    ["o4", 200_000],
    ["gemini", 1_048_576],
    ["deepseek", 128_000],
    ["grok", 256_000],
    ["kimi", 256_000],
  ];
  return table.find(([prefix]) => m.includes(prefix))?.[1] ?? 128_000;
}

export const SLASH_COMMANDS: { name: string; hint: string }[] = [
  { name: "/plan", hint: "Plan first: read-only investigation and a step-by-step plan" },
  { name: "/compact", hint: "Summarize the conversation to free up context" },
  { name: "/init", hint: "Analyze the project and write AGENTS.md" },
  { name: "/new", hint: "Start a new chat" },
  { name: "/history", hint: "Browse previous chats for this project" },
  { name: "/changes", hint: "Review and revert files changed in this chat" },
  { name: "/export", hint: "Save this chat as Markdown" },
  { name: "/mcp", hint: "Show MCP server status" },
  { name: "/cost", hint: "Show tokens and cost for this chat" },
];

export const INIT_PROMPT = `Analyze this codebase and create or update AGENTS.md in the project root.
Include: what the project is, how to install, build, run and test it (exact commands), the layout of the main folders, code style and conventions you can infer, and anything an AI agent must know to work here safely. Keep it concise and accurate; read the relevant files first instead of guessing.`;

export function formatCost(cost: number): string {
  if (!cost) return "$0.00";
  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`;
}

export function transcriptToMarkdown(title: string, items: ChatItem[]): string {
  const out: string[] = [`# ${title || "Agent chat"}`, ""];
  for (const item of items) {
    switch (item.kind) {
      case "user":
        out.push("## User", "", item.text, "");
        break;
      case "assistant":
        out.push("## Agent", "", item.text, "");
        break;
      case "thinking":
        out.push("<details><summary>Thinking</summary>", "", item.text, "", "</details>", "");
        break;
      case "compacted":
        out.push("## Summary of earlier conversation", "", item.summary, "");
        break;
      case "error":
        out.push(`> Error: ${item.text}`, "");
        break;
      case "tool":
        out.push(
          `### Tool: ${item.name} (${item.status})`,
          "",
          "```json",
          JSON.stringify(item.input, null, 2),
          "```",
          ""
        );
        if (item.output) out.push("```", item.output.slice(0, 4000), "```", "");
        break;
    }
  }
  return out.join("\n");
}
