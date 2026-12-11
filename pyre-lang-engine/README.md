# Pyre Language Engine (`pyre-lang-engine`)

Dedicated Python runtime compiler, AST analyzer, and live documentation introspection engine for **Pyre IDE**.

## Capabilities
- **Live Compiler Introspection**: Uses the active Python interpreter (`ast`, `compile`, `importlib`, `inspect`, `builtins`) to resolve real runtime modules, classes, functions, methods, and builtins.
- **Parameter & Docstring Extraction**: Extracts exact function/class signatures (`inspect.signature`), parameter types/defaults, return types, and full docstrings (`inspect.getdoc`).
- **Call Signature & Hover Docs**: Resolves symbols under the cursor or active call `func(...)` with active parameter index highlighting.
- **Syntax Diagnostics**: Runs Python's `compile()` to surface exact `SyntaxError` / `IndentationError` positions.
