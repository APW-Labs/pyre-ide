# Pyre IDE

<div align="center">
  <img src="src/assets/pyre-icon.png" alt="Pyre IDE logo" width="180" />
  <h3>A modern, focused desktop workspace for Python development</h3>
  <p>
    Built with React, TypeScript, Rust, Tauri, and CodeMirror.
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-0.1.0-blue" alt="Version 0.1.0" />
    <img src="https://img.shields.io/badge/Tauri-2-24C8DB" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/React-19-61DAFB" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-6.0-3178C6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Rust-2024-orange" alt="Rust 2024" />
  </p>
</div>

---

Pyre IDE is a desktop-first development environment created to keep editing, Python execution, project navigation, and workspace tooling in one calm, compact interface. The frontend delivers a responsive Atom-inspired editor experience, while Rust and Tauri provide native file access, process control, Git information, dialogs, and system integration.

> Pyre IDE is currently in active development. Features and APIs may change between releases.

## Highlights

- **CodeMirror-powered editing** with Python, JavaScript, TypeScript, Rust, HTML, CSS, JSON, Markdown, and plain-text grammars
- **Runtime-aware Python intelligence** with live completions, hover documentation, signature help, parameter highlighting, and syntax diagnostics
- **Split editor panes** for working across multiple files and views
- **Project explorer** with file and folder creation, renaming, deletion, and recursive file search
- **Git-aware status** for the open project, including branch and change information
- **Interactive Python execution** with live stdout/stderr streaming and stdin support
- **Python environment management** for detected interpreters and virtual-environment creation
- **Find and replace** for both the active document and the whole project
- **Command palette and fuzzy finder** for fast keyboard-driven navigation
- **Configurable workspace** with themes, accent colors, typography, indentation, wrapping, line numbers, guides, and autosave
- **Native desktop windowing** with a custom frameless interface and Atom-inspired visual language

## Python Intelligence

Pyre includes a dedicated language engine at `pyre-lang-engine/`. It uses the selected Python interpreter to inspect real runtime objects and surface information for the code being edited.

The engine provides:

- Runtime symbol completion
- Exact function and method signatures
- Parameter annotations and default values
- Active parameter highlighting in call expressions
- Hover documentation and docstrings
- `SyntaxError` and `IndentationError` diagnostics
- Import and project-root-aware runtime analysis

The analysis service launches against the interpreter selected in the Python console, making results reflect the active environment rather than a separate, disconnected analysis model.

## Interface

The workspace combines familiar IDE capabilities in a lightweight native shell:

| Area | Purpose |
| --- | --- |
| File tree | Browse and manage project files |
| Tab and split panes | Edit several files or views simultaneously |
| Editor | CodeMirror editing with grammar-aware behavior |
| Bottom dock | Python console, project search, and environment management |
| Status bar | Project and active-editor information |
| Command palette | Discover and run workspace actions |
| Fuzzy finder | Quickly open files in the current project |
| Settings | Configure editor and interface behavior |

## Technology

| Layer | Technology |
| --- | --- |
| Desktop runtime | Tauri 2 |
| Application shell | Rust 2024 |
| Frontend | React 19, TypeScript |
| Build tooling | Vite 8, pnpm |
| Editor | CodeMirror 6 |
| Python analysis | Embedded Python runtime analyzer |
| Python execution | Native subprocess management with streamed I/O |

## Getting Started

### Prerequisites

Install the following tools:

- [Node.js](https://nodejs.org/) 20 or later
- [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install) with Cargo
- [Python](https://www.python.org/) 3.9 or later
- Tauri 2 platform dependencies for your operating system

The Tauri system requirements are available in the [Tauri prerequisite guide](https://v2.tauri.app/start/prerequisites/).

### Development Setup

```bash
git clone https://github.com/APW-Labs/pyre-ide.git
cd pyre-ide
pnpm install
pnpm tauri dev
```

This starts the Vite frontend and opens the native Tauri application.

> Pyre's native Rust package uses the public `APW-Labs/pyre-python-engine` repository for interpreter discovery and virtual-environment management. Cargo resolves this dependency automatically from `src-tauri/Cargo.toml`.

## Project Structure

```text
pyre-ide/
├── src/                  React frontend and IDE components
│   ├── components/       Editor, explorer, dock, menus, and overlays
│   ├── editor/           CodeMirror themes and language extensions
│   ├── styles/           Application styles
│   ├── types/            Shared TypeScript models
│   └── utils/            Frontend utilities
├── src-tauri/            Native Tauri and Rust application
│   ├── src/              Commands, process management, and workspace logic
│   └── capabilities/     Tauri capability configuration
├── pyre-lang-engine/     Python runtime analysis engine
└── public/               Public web assets
```

## Available Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the Vite development server |
| `pnpm build` | Type-check and build the frontend |
| `pnpm preview` | Preview the production frontend build |
| `pnpm tauri dev` | Run Pyre IDE in desktop development mode |
| `pnpm tauri build` | Create a platform-specific desktop release |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Run Rust-side tests |

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+P` | Open fuzzy file finder |
| `Ctrl+Shift+P` | Open command palette |
| `Ctrl+Shift+O` | Open a project folder |
| `Ctrl+F` | Find in the active editor |
| `Ctrl+H` | Open find and replace |
| `Ctrl+Shift+F` | Search across the project |
| `Ctrl+\`` | Toggle the bottom dock |
| `F5` | Run the active Python script |

Shortcuts can vary slightly by operating system and active workspace state.

## Building a Release

Verify the native dependency configuration, then run:

```bash
pnpm tauri build
```

Release artifacts are generated by Tauri for the active operating system. On supported platforms, the build may produce installers, application bundles, RPM or DEB packages, AppImage files, or platform-native archives according to the configuration in `src-tauri/tauri.conf.json`.

## Development

Run frontend checks with:

```bash
pnpm build
```

Rust-side checks can be run with:

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

Keep changes focused and follow the existing structure for React components, Tauri commands, editor extensions, and shared types.

## Contributing

Contributions are welcome.

1. Fork the repository.
2. Create a descriptive feature branch.
3. Make a focused, tested change.
4. Open a pull request that explains the behavior and rationale.

Please avoid committing machine-specific dependency paths or generated build artifacts.

## License

License terms have not yet been published in this repository. Add or confirm an appropriate license before distributing Pyre IDE or derivative binaries.

---

<div align="center">
  <sub>Designed and developed by <strong>APW Labs</strong></sub>
</div>
