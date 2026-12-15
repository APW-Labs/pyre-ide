import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AtomSelect } from "../AtomSelect";
import { Octicon } from "../Octicon";
import {
  AgentConfig,
  AgentProfile,
  contextWindowOf,
  InstructionFiles,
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

  useEffect(() => {
    setDraft(selected);
  }, [selectedId, config]);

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

  const setPermission = (kind: "edit" | "terminal", mode: PermissionMode) =>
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
        <div className="pyre-agent-perm">
          <span>
            File edits
            <em>edit_file, write_file</em>
          </span>
          <AtomSelect
            size="sm"
            value={config.permissions.edit}
            options={PERMISSION_OPTIONS}
            onChange={(v) => setPermission("edit", v as PermissionMode)}
          />
        </div>
        <div className="pyre-agent-perm">
          <span>
            Terminal
            <em>run_command</em>
          </span>
          <AtomSelect
            size="sm"
            value={config.permissions.terminal}
            options={PERMISSION_OPTIONS}
            onChange={(v) => setPermission("terminal", v as PermissionMode)}
          />
        </div>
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
