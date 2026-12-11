use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

const EMBEDDED_ANALYZER: &str = include_str!("../../pyre-lang-engine/pyre_lang/analyzer.py");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PythonParamInfo {
    pub name: String,
    pub annotation: Option<String>,
    pub default: Option<String>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PythonCompletionItem {
    pub label: String,
    pub kind: String,
    pub detail: String,
    pub signature: Option<String>,
    pub return_type: Option<String>,
    pub params: Vec<PythonParamInfo>,
    pub summary: String,
    pub doc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PythonSymbolDoc {
    pub name: String,
    pub kind: String,
    pub detail: String,
    pub signature: Option<String>,
    pub return_type: Option<String>,
    pub params: Vec<PythonParamInfo>,
    pub summary: String,
    pub doc: String,
    pub active_param: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PythonDiagnosticItem {
    pub line: usize,
    pub col: usize,
    pub end_line: usize,
    pub end_col: usize,
    pub message: String,
    pub severity: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PythonAnalysisResult {
    #[serde(default)]
    pub completions: Vec<PythonCompletionItem>,
    #[serde(default)]
    pub from_offset: usize,
    pub hover: Option<PythonSymbolDoc>,
    pub signature_help: Option<PythonSymbolDoc>,
    #[serde(default)]
    pub diagnostics: Vec<PythonDiagnosticItem>,
    pub error: Option<String>,
}

#[derive(Serialize)]
struct AnalyzerPayload {
    code: String,
    line: usize,
    col: usize,
    file_path: Option<String>,
    project_root: Option<String>,
    mode: String,
}

fn find_analyzer_script() -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok()?;
    let candidates = [
        cwd.join("pyre-lang-engine/pyre_lang/analyzer.py"),
        cwd.join("../pyre-lang-engine/pyre_lang/analyzer.py"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

#[tauri::command]
pub async fn analyze_python_runtime(
    python_path: String,
    code: String,
    line: usize,
    col: usize,
    file_path: Option<String>,
    project_root: Option<String>,
    mode: String,
) -> Result<PythonAnalysisResult, String> {
    let interpreter = if python_path.trim().is_empty() {
        "python3".to_string()
    } else {
        python_path
    };

    let payload = AnalyzerPayload {
        code,
        line,
        col,
        file_path,
        project_root,
        mode,
    };
    let payload_json = serde_json::to_string(&payload).map_err(|e| e.to_string())?;

    let mut cmd = Command::new(&interpreter);
    if let Some(script_path) = find_analyzer_script() {
        cmd.arg(script_path);
    } else {
        cmd.args(["-c", EMBEDDED_ANALYZER]);
    }

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn Python analyzer ({}): {}", interpreter, e))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(payload_json.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let output = tokio::time::timeout(Duration::from_millis(2500), child.wait_with_output())
        .await
        .map_err(|_| "Python runtime analyzer timed out".to_string())?
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        let err_txt = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err_txt.is_empty() {
            "Python analyzer exited with non-zero status".to_string()
        } else {
            err_txt
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str::<PythonAnalysisResult>(&stdout)
        .map_err(|e| format!("Invalid analyzer JSON output: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn runtime_analyzer_returns_docs_for_json_dumps() {
        let res = analyze_python_runtime(
            "python3".to_string(),
            "import json\njson.dum".to_string(),
            2,
            8,
            None,
            None,
            "complete".to_string(),
        )
        .await
        .unwrap();

        assert!(res.completions.iter().any(|c| c.label == "dumps" && !c.doc.is_empty()));
    }
}
