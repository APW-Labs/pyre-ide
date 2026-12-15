use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use super::provider::Message;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Entry {
    User {
        text: String,
        turn: u32,
        #[serde(default)]
        images: Vec<String>,
    },
    Assistant { text: String },
    Thinking { text: String },
    Tool {
        id: String,
        name: String,
        input: Value,
        #[serde(default)]
        output: Option<String>,
        status: String,
    },
    Error { text: String },
    Compacted { summary: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Todo {
    pub content: String,
    pub status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Checkpoint {
    pub turn: u32,
    pub path: String,
    pub existed: bool,
    pub original: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TurnMark {
    pub turn: u32,
    pub history_len: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Stored {
    pub id: String,
    pub title: String,
    pub root: String,
    pub created: u64,
    pub updated: u64,
    #[serde(default)]
    pub history: Vec<Message>,
    #[serde(default)]
    pub transcript: Vec<Entry>,
    #[serde(default)]
    pub todos: Vec<Todo>,
    #[serde(default)]
    pub checkpoints: Vec<Checkpoint>,
    #[serde(default)]
    pub marks: Vec<TurnMark>,
    #[serde(default)]
    pub turn: u32,
    #[serde(default)]
    pub context_tokens: u64,
    #[serde(default)]
    pub cost: f64,
    #[serde(default)]
    pub output_tokens: u64,
}

#[derive(Serialize)]
pub struct FileChange {
    pub path: String,
    pub status: String,
    pub additions: usize,
    pub deletions: usize,
    pub diff: String,
}

fn first_checkpoints(stored: &Stored) -> Vec<&Checkpoint> {
    let mut sorted: Vec<&Checkpoint> = stored.checkpoints.iter().collect();
    sorted.sort_by_key(|c| c.turn);
    let mut seen = HashSet::new();
    sorted.into_iter().filter(|c| seen.insert(c.path.clone())).collect()
}

pub fn changes(stored: &Stored) -> Vec<FileChange> {
    first_checkpoints(stored)
        .into_iter()
        .filter_map(|c| {
            if c.existed && c.original.is_none() {
                return None;
            }
            let before = c.original.clone().unwrap_or_default();
            let after = fs::read_to_string(&c.path).ok();
            let status = match (c.existed, after.is_some()) {
                (false, true) => "added",
                (true, false) => "deleted",
                (false, false) => return None,
                (true, true) => "modified",
            };
            let after = after.unwrap_or_default();
            if status == "modified" && before == after {
                return None;
            }
            let diff = similar::TextDiff::from_lines(&before, &after);
            let (mut additions, mut deletions) = (0, 0);
            for change in diff.iter_all_changes() {
                match change.tag() {
                    similar::ChangeTag::Insert => additions += 1,
                    similar::ChangeTag::Delete => deletions += 1,
                    similar::ChangeTag::Equal => {}
                }
            }
            Some(FileChange {
                path: c.path.clone(),
                status: status.into(),
                additions,
                deletions,
                diff: diff.unified_diff().context_radius(3).to_string(),
            })
        })
        .collect()
}

pub fn revert_file(stored: &mut Stored, path: &str) -> Result<(), String> {
    let checkpoint = first_checkpoints(stored)
        .into_iter()
        .find(|c| c.path == path)
        .cloned()
        .ok_or("No recorded change for this file")?;
    match (&checkpoint.original, checkpoint.existed) {
        (Some(text), _) => fs::write(path, text).map_err(|e| e.to_string())?,
        (None, false) => {
            let _ = fs::remove_file(path);
        }
        (None, true) => return Err("The original content of this file was not text and cannot be restored".into()),
    }
    stored.checkpoints.retain(|c| c.path != path);
    Ok(())
}

#[derive(Serialize)]
pub struct SessionSummary {
    pub id: String,
    pub title: String,
    pub updated: u64,
    pub turns: u32,
}

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn dir() -> PathBuf {
    crate::projects::home_directory()
        .join(".pyre-ide")
        .join("agent")
        .join("sessions")
}

fn file_for(id: &str) -> Option<PathBuf> {
    let valid = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    valid.then(|| dir().join(format!("{id}.json")))
}

pub fn same_root(a: &str, b: &str) -> bool {
    let norm = |p: &str| {
        let p = p.replace('\\', "/").trim_end_matches('/').to_string();
        if cfg!(windows) { p.to_lowercase() } else { p }
    };
    norm(a) == norm(b)
}

pub fn save(stored: &Stored) -> Result<(), String> {
    if stored.transcript.is_empty() {
        return Ok(());
    }
    let path = file_for(&stored.id).ok_or("Invalid session id")?;
    fs::create_dir_all(dir()).map_err(|e| e.to_string())?;
    let raw = serde_json::to_string(stored).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, raw).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

pub fn load(id: &str) -> Option<Stored> {
    let raw = fs::read_to_string(file_for(id)?).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn title_from(text: &str) -> String {
    let line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
    let mut title: String = line.chars().take(60).collect();
    if line.chars().count() > 60 {
        title.push('…');
    }
    if title.is_empty() { "New chat".into() } else { title }
}

pub fn record_checkpoint(stored: &mut Stored, path: &std::path::Path) {
    let key = path.to_string_lossy().to_string();
    let turn = stored.turn;
    if stored.checkpoints.iter().any(|c| c.turn == turn && c.path == key) {
        return;
    }
    stored.checkpoints.push(Checkpoint {
        turn,
        existed: path.exists(),
        original: fs::read_to_string(path).ok(),
        path: key,
    });
}

pub fn rewind(stored: &mut Stored, turn: u32) -> Result<Vec<String>, String> {
    let mut affected: Vec<&Checkpoint> = stored.checkpoints.iter().filter(|c| c.turn >= turn).collect();
    affected.sort_by_key(|c| c.turn);
    let mut seen = HashSet::new();
    let mut restored = Vec::new();
    for checkpoint in affected {
        if !seen.insert(checkpoint.path.clone()) {
            continue;
        }
        match (&checkpoint.original, checkpoint.existed) {
            (Some(text), _) => fs::write(&checkpoint.path, text).map_err(|e| format!("{}: {e}", checkpoint.path))?,
            (None, false) => {
                let _ = fs::remove_file(&checkpoint.path);
            }
            (None, true) => continue,
        }
        restored.push(checkpoint.path.clone());
    }
    stored.checkpoints.retain(|c| c.turn < turn);

    if let Some(pos) = stored
        .transcript
        .iter()
        .position(|e| matches!(e, Entry::User { turn: t, .. } if *t == turn))
    {
        stored.transcript.truncate(pos);
    }
    match stored.marks.iter().find(|m| m.turn == turn) {
        Some(mark) if mark.history_len <= stored.history.len() => stored.history.truncate(mark.history_len),
        _ => stored.history.clear(),
    }
    stored.marks.retain(|m| m.turn < turn);
    stored.context_tokens = 0;
    stored.updated = now_secs();
    Ok(restored)
}

#[tauri::command]
pub async fn agent_list_sessions(root_path: String) -> Result<Vec<SessionSummary>, String> {
    let Ok(entries) = fs::read_dir(dir()) else { return Ok(Vec::new()) };
    let mut out: Vec<SessionSummary> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| fs::read_to_string(e.path()).ok())
        .filter_map(|raw| serde_json::from_str::<Stored>(&raw).ok())
        .filter(|s| same_root(&s.root, &root_path))
        .map(|s| SessionSummary { id: s.id, title: s.title, updated: s.updated, turns: s.turn })
        .collect();
    out.sort_by(|a, b| b.updated.cmp(&a.updated));
    Ok(out)
}

#[tauri::command]
pub async fn agent_delete_session(session_id: String) -> Result<(), String> {
    match file_for(&session_id) {
        Some(path) if path.exists() => fs::remove_file(path).map_err(|e| e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewind_restores_files_and_truncates() {
        let dir = std::env::temp_dir().join(format!("pyre_rewind_{}", now_secs()));
        fs::create_dir_all(&dir).unwrap();
        let edited = dir.join("a.txt");
        let created = dir.join("b.txt");
        fs::write(&edited, "v1").unwrap();

        let mut s = Stored { turn: 1, ..Default::default() };
        s.transcript.push(Entry::User { text: "one".into(), turn: 1, images: Vec::new() });
        s.marks.push(TurnMark { turn: 1, history_len: 0 });
        s.history.push(Message::user("one"));
        record_checkpoint(&mut s, &edited);
        record_checkpoint(&mut s, &created);
        fs::write(&edited, "v2").unwrap();
        fs::write(&created, "new").unwrap();

        assert_eq!(changes(&s).len(), 2);
        let restored = rewind(&mut s, 1).unwrap();
        assert_eq!(restored.len(), 2);
        assert_eq!(fs::read_to_string(&edited).unwrap(), "v1");
        assert!(!created.exists());
        assert!(s.transcript.is_empty() && s.history.is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_bad_ids() {
        assert!(file_for("../x").is_none());
        assert!(file_for("abc-123").is_some());
    }
}
