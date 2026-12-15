use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use super::provider::{self, ModelInfo};

const KEYRING_SERVICE: &str = "pyre-ide-agent";

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    Anthropic,
    Openai,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PermissionMode {
    Off,
    #[default]
    Ask,
    Auto,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub provider: ProviderKind,
    pub base_url: String,
    pub model: String,
    #[serde(default = "default_max_tokens")]
    pub max_tokens: u32,
    #[serde(default)]
    pub has_key: bool,
    #[serde(default)]
    pub context_window: u64,
    #[serde(default)]
    pub models: Vec<ModelInfo>,
    #[serde(default)]
    pub thinking: bool,
    #[serde(default = "default_thinking_budget")]
    pub thinking_budget: u32,
    #[serde(default)]
    pub reasoning_effort: String,
    #[serde(default)]
    pub price_input: f64,
    #[serde(default)]
    pub price_output: f64,
}

impl Profile {
    pub fn prices(&self) -> (f64, f64) {
        let listed = self.models.iter().find(|m| m.id == self.model);
        let pick = |own: f64, from_list: Option<f64>| if own > 0.0 { own } else { from_list.unwrap_or(0.0) };
        (
            pick(self.price_input, listed.and_then(|m| m.price_input)),
            pick(self.price_output, listed.and_then(|m| m.price_output)),
        )
    }

    pub fn context_window(&self) -> u64 {
        if self.context_window > 0 {
            return self.context_window;
        }
        self.models
            .iter()
            .find(|m| m.id == self.model)
            .and_then(|m| m.context_window)
            .unwrap_or_else(|| guess_context(&self.model))
    }
}

pub fn guess_context(model: &str) -> u64 {
    let m = model.to_lowercase();
    let table: &[(&str, u64)] = &[
        ("claude", 200_000),
        ("gpt-4.1", 1_047_576),
        ("gpt-5", 400_000),
        ("gpt-4o", 128_000),
        ("o1", 200_000),
        ("o3", 200_000),
        ("o4", 200_000),
        ("gemini", 1_048_576),
        ("deepseek", 128_000),
        ("grok", 256_000),
        ("kimi", 256_000),
        ("qwen", 128_000),
        ("llama", 128_000),
        ("mistral", 128_000),
        ("gemma", 128_000),
        ("phi", 128_000),
    ];
    table
        .iter()
        .find(|(prefix, _)| m.contains(prefix))
        .map(|(_, ctx)| *ctx)
        .unwrap_or(128_000)
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Permissions {
    #[serde(default)]
    pub edit: PermissionMode,
    #[serde(default)]
    pub terminal: PermissionMode,
    #[serde(default)]
    pub web: PermissionMode,
    #[serde(default)]
    pub mcp: PermissionMode,
    #[serde(default)]
    pub allowed_commands: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct McpServer {
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AgentConfig {
    #[serde(default)]
    pub profiles: Vec<Profile>,
    #[serde(default)]
    pub active_profile: Option<String>,
    #[serde(default)]
    pub permissions: Permissions,
    #[serde(default)]
    pub global_instructions: String,
    #[serde(default = "default_max_steps")]
    pub max_steps: u32,
    #[serde(default)]
    pub mcp_servers: Vec<McpServer>,
}

fn default_max_tokens() -> u32 {
    8192
}

fn default_thinking_budget() -> u32 {
    8000
}

fn default_true() -> bool {
    true
}

fn default_max_steps() -> u32 {
    50
}

impl Default for AgentConfig {
    fn default() -> Self {
        Self {
            profiles: vec![Profile {
                id: "anthropic".into(),
                name: "Claude".into(),
                provider: ProviderKind::Anthropic,
                base_url: "https://api.anthropic.com".into(),
                model: "claude-sonnet-5-5".into(),
                max_tokens: default_max_tokens(),
                has_key: false,
                context_window: 0,
                models: Vec::new(),
                thinking: false,
                thinking_budget: default_thinking_budget(),
                reasoning_effort: String::new(),
                price_input: 0.0,
                price_output: 0.0,
            }],
            active_profile: Some("anthropic".into()),
            permissions: Permissions::default(),
            global_instructions: String::new(),
            max_steps: default_max_steps(),
            mcp_servers: Vec::new(),
        }
    }
}

impl AgentConfig {
    pub fn active(&self) -> Option<&Profile> {
        let id = self.active_profile.as_deref()?;
        self.profiles.iter().find(|p| p.id == id)
    }
}

fn config_path() -> PathBuf {
    crate::projects::home_directory()
        .join(".pyre-ide")
        .join("agent.json")
}

pub fn read() -> AgentConfig {
    fs::read_to_string(config_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn load() -> AgentConfig {
    let mut config = read();
    for profile in &mut config.profiles {
        profile.has_key = get_key(&profile.id).is_some();
    }
    config
}

pub fn save(config: &AgentConfig) -> Result<(), String> {
    let path = config_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let raw = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    fs::write(path, raw).map_err(|e| e.to_string())
}

pub fn get_key(profile_id: &str) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, profile_id)
        .ok()?
        .get_password()
        .ok()
        .filter(|k| !k.is_empty())
}

pub fn set_key(profile_id: &str, key: Option<&str>) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, profile_id).map_err(|e| e.to_string())?;
    match key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) => entry.set_password(k).map_err(|e| e.to_string()),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        },
    }
}

#[tauri::command]
pub async fn agent_load_config() -> Result<AgentConfig, String> {
    Ok(load())
}

#[tauri::command]
pub async fn agent_save_config(config: AgentConfig) -> Result<AgentConfig, String> {
    let removed: Vec<String> = read()
        .profiles
        .into_iter()
        .filter(|old| !config.profiles.iter().any(|p| p.id == old.id))
        .map(|p| p.id)
        .collect();
    for id in removed {
        let _ = set_key(&id, None);
    }
    save(&config)?;
    Ok(load())
}

async fn fetch_models(profile: &Profile) -> Result<Vec<ModelInfo>, String> {
    let key = get_key(&profile.id);
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        provider::list_models(&provider::client(), profile, key.as_deref()),
    )
    .await
    .map_err(|_| "Timed out while listing models".to_string())?
}

fn store_models(profile_id: &str, models: Vec<ModelInfo>) -> Result<(), String> {
    let mut config = read();
    let Some(profile) = config.profiles.iter_mut().find(|p| p.id == profile_id) else {
        return Ok(());
    };
    if profile.model.trim().is_empty() {
        if let Some(first) = models.first() {
            profile.model = first.id.clone();
        }
    }
    profile.models = models;
    save(&config)
}

#[tauri::command]
pub async fn agent_set_key(profile_id: String, key: Option<String>) -> Result<AgentConfig, String> {
    set_key(&profile_id, key.as_deref())?;
    if key.is_some() {
        if let Some(profile) = read().profiles.into_iter().find(|p| p.id == profile_id) {
            if let Ok(models) = fetch_models(&profile).await {
                store_models(&profile_id, models)?;
            }
        }
    }
    Ok(load())
}

#[tauri::command]
pub async fn agent_refresh_models(profile_id: String) -> Result<AgentConfig, String> {
    let profile = read()
        .profiles
        .into_iter()
        .find(|p| p.id == profile_id)
        .ok_or("Profile not found")?;
    let models = fetch_models(&profile).await?;
    if models.is_empty() {
        return Err("The provider returned no models".into());
    }
    store_models(&profile_id, models)?;
    Ok(load())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_prefers_override_then_listing_then_guess() {
        let mut p = AgentConfig::default().profiles.remove(0);
        assert_eq!(p.context_window(), 200_000);
        p.models = vec![ModelInfo {
            id: p.model.clone(),
            context_window: Some(1_000_000),
            price_input: Some(3.0),
            price_output: None,
        }];
        assert_eq!(p.prices(), (3.0, 0.0));
        assert_eq!(p.context_window(), 1_000_000);
        p.context_window = 32_000;
        assert_eq!(p.context_window(), 32_000);
    }
}
