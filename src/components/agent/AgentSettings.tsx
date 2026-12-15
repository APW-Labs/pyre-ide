import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AtomSelect } from "../AtomSelect";
import { Octicon } from "../Octicon";
import {
  AgentConfig,
  AgentProfile,
  contextWindowOf,
  InstructionFiles,
  McpServer,
  McpStatus,
  ModelInfo,
  PermissionMode,
  PROVIDER_PRESETS,
} from "./types";
import type { AtomNotificationKind } from "../../types/atom";

interface AgentSettingsProps {
  config: AgentConfig;
  instructions: InstructionFiles | null;
  onSaveConfig: (config: AgentConfig) => Promise<void>;
  onSetKey: (profileId: string, key: string | null) => Promise<void>;
  onOpenInstructions: (path: string, exists: boolean) => void;
  onNotify: (msg: string, kind?: AtomNotificationKind) => void;
  onBack: () => void;
}

const PERMISSION_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "ask", label: "Ask" },
  { value: "auto", label: "Auto" },
];

const EFFORT_OPTIONS = [
  { value: "", label: "Default" },
  { value: "minimal", label: "Minimal" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

const PERMISSION_ROWS: { kind: "edit" | "terminal" | "web" | "mcp"; label: string; tools: string }[] = [
  { kind: "edit", label: "File edits", tools: "edit, write, delete, move" },
  { kind: "terminal", label: "Terminal", tools: "run_command" },
  { kind: "web", label: "Web", tools: "web_fetch" },
  { kind: "mcp", label: "MCP tools", tools: "tools from MCP servers" },
];

const parseEnv = (text: string) =>
  Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim()])
  );

const McpServerForm: React.FC<{
  server: McpServer;
  status: McpStatus | undefined;
  onSave: (server: McpServer) => void;
  onRemove: () => void;
}> = ({ server, status, onSave, onRemove }) => {
  const [name, setName] = useState(server.name);
  const [command, setCommand] = useState([server.command, ...server.args].join(" "));
  const [env, setEnv] = useState(
    Object.entries(server.env)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n")
  );
  const save = () => {
    const [cmd = "", ...args] = command.trim().split(/\s+/);
    onSave({ ...server, name: name.trim(), command: cmd, args, env: parseEnv(env) });
  };
  const state = !server.enabled
    ? "disabled"
    : status?.running
      ? `${status.tools.length} tools`
      : status?.error
        ? "failed"
        : "not started";
  return (
    <div className="pyre-agent-mcp">
      <div className="pyre-agent-row">
        <input
          type="checkbox"
          checked={server.enabled}
          title="Enabled"
          onChange={(e) => onSave({ ...server, enabled: e.target.checked })}
        />
        <input className="atom-input pyre-agent-grow" value={name} placeholder="name" onChange={(e) => setName(e.target.value)} />
        <em className={`pyre-agent-mcp-state ${status?.error ? "error" : ""}`}>{state}</em>
      </div>
      <input
        className="atom-input"
        value={command}
        spellCheck={false}
        placeholder="npx -y @modelcontextprotocol/server-filesystem ."
        onChange={(e) => setCommand(e.target.value)}
      />
      <textarea
        className="atom-input pyre-agent-textarea"
        value={env}
        spellCheck={false}
        rows={2}
        placeholder="ENV_VAR=value (one per line)"
        onChange={(e) => setEnv(e.target.value)}
      />
      {status?.error && <pre className="pyre-agent-mcp-error">{status.error}</pre>}
      <div className="pyre-agent-row pyre-agent-actions">
        <button type="button" className="atom-btn sm danger" onClick={onRemove}>
          Remove
        </button>
        <div className="pyre-agent-grow" />
        <button type="button" className="atom-btn sm primary" onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
};

export const AgentSettings: React.FC<AgentSettingsProps> = ({
  config,
  instructions,
  onSaveConfig,
  onSetKey,
  onOpenInstructions,
  onNotify,
  onBack,
}) => {
  const [selectedId, setSelectedId] = useState(config.active_profile ?? config.profiles[0]?.id ?? "");
  const selected = config.profiles.find((p) => p.id === selectedId) ?? null;
  const [draft, setDraft] = useState<AgentProfile | null>(selected);
  const [keyInput, setKeyInput] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<McpStatus[]>([]);
  const [allowedText, setAllowedText] = useState(config.permissions.allowed_commands.join("\n"));

  useEffect(() => {
    setDraft(selected);
  }, [selectedId, config]);

  useEffect(() => {
    setAllowedText(config.permissions.allowed_commands.join("\n"));
  }, [config.permissions.allowed_commands]);

  const refreshMcp = () =>
    invoke<McpStatus[]>("agent_mcp_status")
      .then(setMcpStatus)
      .catch((err) => onNotify(`MCP: ${String(err)}`, "error"));

  useEffect(() => {
    if (config.mcp_servers.length) void refreshMcp();
  }, [config.mcp_servers]);

  const saveMcpServers = (mcp_servers: McpServer[]) => void onSaveConfig({ ...config, mcp_servers });

  const saveAllowed = () =>
    void onSaveConfig({
      ...config,
      permissions: {
        ...config.permissions,
        allowed_commands: allowedText
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
      },
    });

  const dirty = Boolean(draft && selected && JSON.stringify(draft) !== JSON.stringify(selected));
  const patch = (changes: Partial<AgentProfile>) => setDraft((d) => (d ? { ...d, ...changes } : d));

  const saveProfile = async () => {
    if (!draft) return;
    if (dirty) {
      await onSaveConfig({ ...config, profiles: config.profiles.map((p) => (p.id === draft.id ? draft : p)) });
    }
    if (keyInput.trim()) {
      await onSetKey(draft.id, keyInput.trim());
      setKeyInput("");
    }
    onNotify(`Saved profile ${draft.name}`, "success");
  };

  const addProfile = async (presetIndex: number) => {
    const preset = PROVIDER_PRESETS[presetIndex];
    if (!preset) return;
    const id = `p-${Date.now().toString(36)}`;
    const profile: AgentProfile = {
      id,
      name: preset.label,
      provider: preset.provider,
      base_url: preset.base_url,
      model: preset.model,
      max_tokens: 8192,
      has_key: false,
      context_window: 0,
      models: [],
      thinking: false,
      thinking_budget: 8000,
      reasoning_effort: "",
      price_input: 0,
      price_output: 0,
    };
    await onSaveConfig({
      ...config,
      profiles: [...config.profiles, profile],
      active_profile: config.active_profile ?? id,
    });
    setSelectedId(id);
  };

  const removeProfile = async () => {
    if (!selected || !window.confirm(`Delete profile "${selected.name}" and its stored key?`)) return;
    const profiles = config.profiles.filter((p) => p.id !== selected.id);
    await onSaveConfig({
      ...config,
      profiles,
      active_profile: config.active_profile === selected.id ? profiles[0]?.id ?? null : config.active_profile,
    });
    setSelectedId(profiles[0]?.id ?? "");
  };

  const fetchModels = async () => {
    if (!draft) return;
    setLoadingModels(true);
    try {
      const list = await invoke<ModelInfo[]>("agent_list_models", { profile: draft, key: keyInput.trim() || null });
      patch({ models: list, model: draft.model || list[0]?.id || "" });
      onNotify(
        list.length ? `Found ${list.length} models. Save to keep them.` : "The provider returned no models",
        list.length ? "success" : "warning"
      );
    } catch (err) {
      onNotify(`Could not list models: ${String(err)}`, "error");
    } finally {
      setLoadingModels(false);
    }
  };

  const listedModel = draft?.models.find((m) => m.id === draft.model);

  const setPermission = (kind: "edit" | "terminal" | "web" | "mcp", mode: PermissionMode) =>
    void onSaveConfig({ ...config, permissions: { ...config.permissions, [kind]: mode } });

  return (
    <div className="pyre-agent-settings">
      <div className="pyre-agent-settings-head">
        <button type="button" className="atom-icon-btn" title="Back to chat" onClick={onBack}>
          <Octicon name="arrow-left" size={14} />
        </button>
        <span>Agent settings</span>
      </div>

      <section className="pyre-agent-section">
        <div className="pyre-agent-section-title">Profiles</div>
        <div className="pyre-agent-row">
          <div className="pyre-agent-grow">
            <AtomSelect
              size="sm"
              value={selectedId}
              options={config.profiles.map((p) => ({ value: p.id, label: `${p.name}${p.has_key ? "" : " (no key)"}` }))}
              onChange={(v) => setSelectedId(String(v))}
              ariaLabel="Profile"
            />
          </div>
          <div className="pyre-agent-grow">
            <AtomSelect
              size="sm"
              value=""
              options={[
                { value: "", label: "Add profile..." },
                ...PROVIDER_PRESETS.map((p, i) => ({ value: String(i), label: p.label })),
              ]}
              onChange={(v) => v !== "" && void addProfile(Number(v))}
              ariaLabel="Add profile"
            />
          </div>
        </div>

        {draft && (
          <div className="pyre-agent-form">
            <label className="pyre-agent-field">
              <span>Name</span>
              <input className="atom-input" value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
            </label>
            <label className="pyre-agent-field">
              <span>API format</span>
              <AtomSelect
                size="sm"
                value={draft.provider}
                options={[
                  { value: "anthropic", label: "Anthropic Messages" },
                  { value: "openai", label: "OpenAI-compatible" },
                ]}
                onChange={(v) => patch({ provider: v as AgentProfile["provider"] })}
              />
            </label>
            <label className="pyre-agent-field">
              <span>Base URL</span>
              <input
                className="atom-input"
                value={draft.base_url}
                spellCheck={false}
                onChange={(e) => patch({ base_url: e.target.value })}
              />
            </label>
            <div className="pyre-agent-field">
              <span>Model</span>
              <div className="pyre-agent-row">
                <input
                  className="atom-input pyre-agent-grow"
                  value={draft.model}
                  spellCheck={false}
                  list="pyre-agent-models"
                  placeholder="model id"
                  onChange={(e) => patch({ model: e.target.value })}
                />
                <button type="button" className="atom-btn sm" disabled={loadingModels} onClick={fetchModels}>
                  {loadingModels ? "Loading..." : "Fetch"}
                </button>
              </div>
              <datalist id="pyre-agent-models">
                {draft.models.map((m) => (
                  <option key={m.id} value={m.id} />
                ))}
              </datalist>
              <em className="pyre-agent-hint">
                {draft.models.length
                  ? `${draft.models.length} models available from this provider`
                  : "Models load automatically after you save a key, or press Fetch"}
              </em>
            </div>
            <label className="pyre-agent-field">
              <span>Context window (tokens)</span>
              <input
                className="atom-input"
                type="number"
                min={0}
                value={draft.context_window || ""}
                placeholder={`Auto: ${contextWindowOf({ ...draft, context_window: 0 }).toLocaleString()}`}
                onChange={(e) => patch({ context_window: Math.max(0, Number(e.target.value) || 0) })}
              />
            </label>
            <label className="pyre-agent-field">
              <span>Max output tokens</span>
              <input
                className="atom-input"
                type="number"
                min={256}
                value={draft.max_tokens}
                onChange={(e) => patch({ max_tokens: Math.max(256, Number(e.target.value) || 8192) })}
              />
            </label>
            {draft.provider === "anthropic" ? (
              <div className="pyre-agent-field">
                <span>Extended thinking</span>
                <div className="pyre-agent-row">
                  <label className="pyre-agent-check">
                    <input
                      type="checkbox"
                      checked={draft.thinking}
                      onChange={(e) => patch({ thinking: e.target.checked })}
                    />
                    Enabled
                  </label>
                  <input
                    className="atom-input pyre-agent-grow"
                    type="number"
                    min={1024}
                    step={1024}
                    disabled={!draft.thinking}
                    value={draft.thinking_budget}
                    title="Thinking budget (tokens)"
                    onChange={(e) => patch({ thinking_budget: Math.max(1024, Number(e.target.value) || 8000) })}
                  />
                </div>
              </div>
            ) : (
              <label className="pyre-agent-field">
                <span>Reasoning effort</span>
                <AtomSelect
                  size="sm"
                  value={draft.reasoning_effort}
                  options={EFFORT_OPTIONS}
                  onChange={(v) => patch({ reasoning_effort: String(v) })}
                />
              </label>
            )}
            <div className="pyre-agent-field">
              <span>Price per million tokens (input / output, USD)</span>
              <div className="pyre-agent-row">
                <input
                  className="atom-input pyre-agent-grow"
                  type="number"
                  min={0}
                  step="any"
                  value={draft.price_input || ""}
                  placeholder={listedModel?.price_input ? `Auto: ${listedModel.price_input}` : "input"}
                  onChange={(e) => patch({ price_input: Math.max(0, Number(e.target.value) || 0) })}
                />
                <input
                  className="atom-input pyre-agent-grow"
                  type="number"
                  min={0}
                  step="any"
                  value={draft.price_output || ""}
                  placeholder={listedModel?.price_output ? `Auto: ${listedModel.price_output}` : "output"}
                  onChange={(e) => patch({ price_output: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
            </div>
            <div className="pyre-agent-field">
              <span>
                API key {draft.has_key ? <em className="pyre-agent-ok">stored in system keychain</em> : <em>not set</em>}
              </span>
              <div className="pyre-agent-row">
                <input
                  className="atom-input pyre-agent-grow"
                  type="password"
                  autoComplete="off"
                  value={keyInput}
                  placeholder={draft.has_key ? "Enter a new key to replace it" : "Paste API key (optional for local servers)"}
                  onChange={(e) => setKeyInput(e.target.value)}
                />
                {draft.has_key && (
                  <button type="button" className="atom-btn sm" onClick={() => void onSetKey(draft.id, null)}>
                    Remove
                  </button>
                )}
              </div>
            </div>
            <div className="pyre-agent-row pyre-agent-actions">
              <button type="button" className="atom-btn sm danger" onClick={removeProfile}>
                Delete
              </button>
              <div className="pyre-agent-grow" />
              {config.active_profile !== draft.id && (
                <button
                  type="button"
                  className="atom-btn sm"
                  onClick={() => void onSaveConfig({ ...config, active_profile: draft.id })}
                >
                  Use this profile
                </button>
              )}
              <button
                type="button"
                className="atom-btn sm primary"
                disabled={!dirty && !keyInput.trim()}
                onClick={saveProfile}
              >
                Save
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="pyre-agent-section">
        <div className="pyre-agent-section-title">Permissions</div>
        {PERMISSION_ROWS.map((row) => (
          <div className="pyre-agent-perm" key={row.kind}>
            <span>
              {row.label}
              <em>{row.tools}</em>
            </span>
            <AtomSelect
              size="sm"
              value={config.permissions[row.kind]}
              options={PERMISSION_OPTIONS}
              onChange={(v) => setPermission(row.kind, v as PermissionMode)}
            />
          </div>
        ))}
        <div className="pyre-agent-perm">
          <span>
            Max steps per message
            <em>tool rounds before the agent pauses</em>
          </span>
          <input
            className="atom-input pyre-agent-steps"
            type="number"
            min={1}
            max={500}
            value={config.max_steps}
            onChange={(e) =>
              void onSaveConfig({ ...config, max_steps: Math.min(500, Math.max(1, Number(e.target.value) || 50)) })
            }
          />
        </div>
        <div className="pyre-agent-hint">Reading and searching files is always allowed. Off hides the tool from the model.</div>
        <div className="pyre-agent-field">
          <span>Always-allowed commands</span>
          <textarea
            className="atom-input pyre-agent-textarea"
            rows={3}
            spellCheck={false}
            value={allowedText}
            placeholder={"npm test\ngit status"}
            onChange={(e) => setAllowedText(e.target.value)}
            onBlur={saveAllowed}
          />
          <em className="pyre-agent-hint">
            One prefix per line. Matching commands skip the Ask prompt; chained commands (&&, |, ;) always ask.
          </em>
        </div>
      </section>

      <section className="pyre-agent-section">
        <div className="pyre-agent-section-title pyre-agent-row">
          <span className="pyre-agent-grow">MCP servers</span>
          {config.mcp_servers.length > 0 && (
            <button type="button" className="atom-icon-btn" title="Refresh status" onClick={() => void refreshMcp()}>
              <Octicon name="sync" size={12} />
            </button>
          )}
        </div>
        {config.mcp_servers.map((server, i) => (
          <McpServerForm
            key={`${i}-${server.name}`}
            server={server}
            status={mcpStatus.find((s) => s.name === server.name)}
            onSave={(next) => saveMcpServers(config.mcp_servers.map((s, j) => (j === i ? next : s)))}
            onRemove={() => saveMcpServers(config.mcp_servers.filter((_, j) => j !== i))}
          />
        ))}
        <button
          type="button"
          className="atom-btn sm"
          onClick={() =>
            saveMcpServers([
              ...config.mcp_servers,
              { name: `server${config.mcp_servers.length + 1}`, command: "", args: [], env: {}, enabled: false },
            ])
          }
        >
          Add server
        </button>
        <div className="pyre-agent-hint">Local stdio servers. Their tools appear to the agent as mcp__server__tool.</div>
      </section>

      <section className="pyre-agent-section">
        <div className="pyre-agent-section-title">Instructions</div>
        <div className="pyre-agent-perm">
          <span>
            Project
            <em>{instructions?.project ? instructions.project.split(/[\\/]/).pop() : "AGENTS.md not found"}</em>
          </span>
          <button
            type="button"
            className="atom-btn sm"
            disabled={!instructions}
            onClick={() =>
              instructions &&
              onOpenInstructions(instructions.project ?? instructions.project_candidate, Boolean(instructions.project))
            }
          >
            {instructions?.project ? "Open" : "Create"}
          </button>
        </div>
        <div className="pyre-agent-perm">
          <span>
            Global
            <em>applies to every project</em>
          </span>
          <button
            type="button"
            className="atom-btn sm"
            disabled={!instructions}
            onClick={() => instructions && onOpenInstructions(instructions.global, instructions.global_exists)}
          >
            {instructions?.global_exists ? "Open" : "Create"}
          </button>
        </div>
        <div className="pyre-agent-hint">
          AGENTS.md (or CLAUDE.md) in the project root is added to every request, after the global file.
        </div>
      </section>
    </div>
  );
};
