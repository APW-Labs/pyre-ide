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
}

export interface AgentConfig {
  profiles: AgentProfile[];
  active_profile: string | null;
  permissions: { edit: PermissionMode; terminal: PermissionMode };
  global_instructions: string;
  max_steps: number;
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
  | { type: "tool_start"; session: string; id: string; name: string; input: Record<string, unknown> }
  | { type: "approval"; session: string; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_end"; session: string; id: string; output: string; is_error: boolean }
  | { type: "file_changed"; session: string; path: string }
  | { type: "usage"; session: string; input_tokens: number; output_tokens: number }
  | { type: "done"; session: string; stop_reason: string | null }
  | { type: "error"; session: string; message: string };

export type ToolStatus = "running" | "approval" | "done" | "error";

export type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "error"; text: string }
  | {
      kind: "tool";
      id: string;
      name: string;
      input: Record<string, unknown>;
      status: ToolStatus;
      output?: string;
      approvalId?: string;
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

export function presetOf(permissions: AgentConfig["permissions"]): ModePreset {
  const hit = MODE_PRESETS.find((p) => p.edit === permissions.edit && p.terminal === permissions.terminal);
  return hit ? hit.value : "custom";
}
