# Pyre IDE — Version 1.0.0 Beta Update

**Version:** `1.0.0 Beta` (`1.0.0` in package manifests)
**Maintainers:** APW Labs  
**Architecture:** Tauri 2 (Rust) · React 19 · TypeScript 6 · CodeMirror 6 · Atom UI Aesthetics

---

## Highlights & New Features

### 1. Python Virtual Environment Management
- Automatic discovery of project-local `.venv` / `venv` / `env` / custom `pyvenv.cfg` directories sorted ahead of Conda, Pyenv, and System interpreters.
- Advanced venv creation (`create_venv_advanced`) with base Python interpreter selection and safe project-local deletion (`delete_venv_command`) from the Environments dock tab.
- Automatic project interpreter switching when opening or creating projects.

### 2. Pip Package Manager (SDK Manager Window)
- Android Studio SDK Manager-style modal (`PipManagerModal`) supporting environment selection, installed package listing (`pip_list_packages`), update detection (`pip list --outdated`), Popular PyPI Catalog installs, upgrade/uninstall actions, `pip show` metadata inspection, `requirements.txt` installs, `pip freeze` export, and live streaming `pip` output.

### 3. Project Management & Workspace Memory
- Remembers the last opened project folder across launches and stores recent workspaces in `~/.pyre-ide/workspace_state.json`.
- Dedicated `~/PyreProjects` workspace root with a Project Manager & New Python Project wizard (`ProjectManagerModal`) offering `script`, `package`, and `empty` templates plus optional `.venv` setup.

### 4. Built-in Interactive Terminal
- Real interactive shell (`bash -i` via Python `pty.openpty()`) in the Bottom Dock with automatic virtual environment `PATH` / `VIRTUAL_ENV` activation, keyboard input (`Ctrl+C`, `Ctrl+D`, `Ctrl+L`, `Ctrl+V`, arrows, backspace), command bar, and **Restart Shell**.

### 5. Sidebar & Pane Drag-and-Drop
- Drag files and folders inside the Tree View sidebar to move them cleanly (`rename_path`) with live `.drag-over` drop highlights and automatic open-tab path synchronization.
- Drag files from the sidebar onto any editor pane to open them directly in that split pane.

### 6. Custom Editor Context Menu & Builtin/Stdlib Go to Definition
- Replaces the default WebView popup on two-finger tap / right-click with an Atom context menu (**Cut**, **Copy**, **Paste**, **Select All**, **Go to Definition**, **Go to Declaration**, **Go to Implementation**, **Find All References**, **Show Documentation**, **Toggle Comment**, **Find in Buffer**, **Command Palette**, **Split Right**, **Split Down**).
- Resolving **Go to Definition** / **Go to Declaration** on stdlib symbols (`json.dumps`, etc.) opens the actual system `.py` file at the target line, while C-backed builtins (`len`, `print`, `str.split`, `math.sqrt`, etc.) materialize and open readable `.pyi` stub files with exact runtime signatures and docstrings.

### 7. Regular Syntax & Lint Diagnostics (Red Errors & Yellow Warnings)
- **Python (`pyre-lang-engine/pyre_lang/analyzer.py`):** Reports syntax/indentation errors (red wavy underline) and static AST warnings (yellow wavy underline) for unused imports, unused local variables, bare `except:`, mutable default arguments, unreachable statements, and duplicate dict keys.
- **Multi-language (`src/editor/syntaxDiagnostics.ts`):** Regular background checking for JSON, Java, Kotlin, JavaScript, TypeScript, Rust, CSS, and HTML—underlining unclosed strings/comments, mismatched delimiters, and JSON syntax errors in **red**, and duplicate JSON keys, empty `catch` blocks, leftover `debugger` statements, and empty CSS rulesets in **yellow**, with styled hover tooltips.

### 8. Java, Kotlin Syntax Support & Language File Icons
- Added CodeMirror 6 `StreamLanguage` grammars for **Java** (`.java`) and **Kotlin** (`.kt`, `.kts`) in `src/editor/javaKotlinLang.ts`.
- Upgraded `FileIcon.tsx` with vector emblems for Python, Java, Kotlin, Rust, TypeScript/TSX, JavaScript/JSX, C/C++, Go, HTML/XML/Gradle, CSS/SCSS/Less, JSON, Markdown, Shell, SQL, Git, and Docker.

---

## Changed Files (`git status`)

### Modified (`M`)
- `package.json` — bumped version to `1.0.0`
- `pyre-lang-engine/pyre_lang/analyzer.py` — AST goto/references, builtin `.pyi` stub generation, Python syntax errors & warnings
- `src-tauri/Cargo.lock` — Rust dependency lock update
- `src-tauri/Cargo.toml` — bumped crate version to `1.0.0`
- `src-tauri/src/lang_engine.rs` — `goto` support and runtime diagnostic/goto unit tests
- `src-tauri/src/lib.rs` — registered `python_env`, `terminal`, `projects` modules, `TerminalRegistry`, and new Tauri commands
- `src-tauri/tauri.conf.json` — bumped Tauri app version to `1.0.0`
- `src/App.tsx` — last-project persistence, project/pip/terminal/goto/drag-drop integration, global context menu handling
- `src/components/AboutTab.tsx` — updated version chip and copy string to `1.0.0 Beta`
- `src/components/BottomDock.tsx` — interactive Terminal tab, References tab, improved Environments tab, `AtomSelect` adoption
- `src/components/CodeEditor.tsx` — custom right-click/two-finger tap Atom context menu, `F12`/`Shift+F12` shortcuts, diagnostic toggle sync
- `src/components/FileIcon.tsx` — vector language & config file logos across sidebar and tabs
- `src/components/StatusBar.tsx` — clickable project manager and Pip manager status items
- `src/components/TreeView.tsx` — drag-and-drop file/folder moving with target highlighting
- `src/components/WelcomeTab.tsx` — `1.0.0 Beta` label and Projects quick action
- `src/editor/atomTheme.ts` — Java & Kotlin grammars and unified diagnostics extension wiring
- `src/editor/pythonIntel.ts` — `goto` mode support in `queryPythonRuntime`
- `src/styles/atom-one-dark.css` — styles for Pip Manager, Project Manager, Terminal, Environment cards, drag targets, and diagnostic underlines/tooltips
- `src/types/atom.ts` — types for Pip packages, project workspace state, goto locations, and dock tabs
- `test.py` — existing local scratch/test file in workspace

### New / Untracked (`??`)
- `UPDATE.md` — release summary and `git status` manifest for `1.0.0 Beta`
- `src-tauri/src/projects.rs` — recent projects & `~/PyreProjects` scaffolding commands
- `src-tauri/src/python_env.rs` — venv management and pip SDK manager backend commands
- `src-tauri/src/terminal.rs` — interactive PTY terminal session backend
- `src/components/PipManagerModal.tsx` — Android Studio SDK Manager-style Pip Package Manager modal
- `src/components/ProjectManagerModal.tsx` — Project Manager & New Project modal
- `src/editor/javaKotlinLang.ts` — Java and Kotlin CodeMirror syntax modes
- `src/editor/syntaxDiagnostics.ts` — red error & yellow warning underlines + hover tooltips across languages
- `Test.java` — existing untracked Java test file in workspace

---

## Verification Summary
- **Frontend Build (`pnpm build`):** `tsc && vite build` passed cleanly (`0` TypeScript errors, `80` modules bundled).
- **Rust Backend Tests (`cargo test`):** `6 passed; 0 failed` (`workspace_file_lifecycle_and_search`, `interactive_python_stdin_and_prompt_flush`, `runtime_analyzer_returns_docs_for_json_dumps`, `runtime_analyzer_reports_syntax_errors_and_warnings`, `runtime_analyzer_goto_definition_and_references`, `runtime_analyzer_goto_builtin_and_stdlib_files`).
