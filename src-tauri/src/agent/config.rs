use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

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
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Permissions {
    #[serde(default)]
    pub edit: PermissionMode,
    #[serde(default)]
    pub terminal: PermissionMode,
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
}

fn default_max_tokens() -> u32 {
    8192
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
            }],
            active_profile: Some("anthropic".into()),
            permissions: Permissions::default(),
            global_instructions: String::new(),
            max_steps: default_max_steps(),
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

#[tauri::command]
pub async fn agent_set_key(profile_id: String, key: Option<String>) -> Result<AgentConfig, String> {
    set_key(&profile_id, key.as_deref())?;
    Ok(load())
}
