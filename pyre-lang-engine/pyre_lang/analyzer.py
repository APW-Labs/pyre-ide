#!/usr/bin/env python3
"""
Pyre IDE — Runtime Python Compiler & Documentation Introspection Engine.

Reads a JSON request from stdin:
{
  "code": "...",
  "line": 1,          # 1-based
  "col": 0,           # 0-based UTF-16/char offset on line
  "file_path": "...",
  "project_root": "...",
  "mode": "complete" | "hover" | "diagnostics"
}

Outputs JSON to stdout with runtime completions, parameter signatures,
docstrings, call-signature help, and compiler syntax diagnostics.
"""

from __future__ import annotations

import ast
import builtins
import importlib
import inspect
import io
import json
import keyword
import os
import re
import sys
import tempfile
import tokenize
from typing import Any


MAX_COMPLETIONS = 120
MAX_DOC_CHARS = 1800

BUILTIN_TYPES: dict[str, Any] = {
    "str": str,
    "list": list,
    "dict": dict,
    "set": set,
    "tuple": tuple,
    "int": int,
    "float": float,
    "bool": bool,
    "bytes": bytes,
}


def _safe_unparse(node: ast.AST | None) -> str | None:
    if node is None:
        return None
    try:
        return ast.unparse(node)
    except Exception:
        return None


def _format_param(param: inspect.Parameter) -> dict[str, Any]:
    ann = None
    if param.annotation is not inspect.Parameter.empty:
        ann = (
            param.annotation.__name__
            if hasattr(param.annotation, "__name__")
            else str(param.annotation).replace("typing.", "")
        )
    default = None
    if param.default is not inspect.Parameter.empty:
        try:
            default = repr(param.default)
            if len(default) > 48:
                default = default[:45] + "..."
        except Exception:
            default = "..."
    prefix = ""
    if param.kind == inspect.Parameter.VAR_POSITIONAL:
        prefix = "*"
    elif param.kind == inspect.Parameter.VAR_KEYWORD:
        prefix = "**"
    return {
        "name": f"{prefix}{param.name}",
        "annotation": ann,
        "default": default,
        "kind": str(param.kind).split(".")[-1].lower(),
    }


def _extract_runtime_metadata(obj: Any, name: str) -> dict[str, Any]:
    """Extract kind, parameter signature, return type, and docstring from a live Python object."""
    kind = "variable"
    if inspect.ismodule(obj):
        kind = "module"
    elif inspect.isclass(obj):
        kind = "class"
    elif inspect.ismethod(obj) or inspect.ismethoddescriptor(obj):
        kind = "method"
    elif inspect.isfunction(obj) or inspect.isbuiltin(obj) or inspect.isroutine(obj):
        kind = "function"
    elif isinstance(obj, property) or inspect.isdatadescriptor(obj):
        kind = "property"
    elif name.isupper():
        kind = "constant"
    elif callable(obj):
        kind = "function"

    params: list[dict[str, Any]] = []
    return_type: str | None = None
    signature_str: str | None = None

    if callable(obj) and kind in ("function", "method", "class"):
        try:
            sig = inspect.signature(obj)
            for p in sig.parameters.values():
                if p.name == "self" and kind == "method":
                    continue
                params.append(_format_param(p))
            if sig.return_annotation is not inspect.Signature.empty:
                return_type = (
                    sig.return_annotation.__name__
                    if hasattr(sig.return_annotation, "__name__")
                    else str(sig.return_annotation).replace("typing.", "")
                )
            signature_str = str(sig)
        except (ValueError, TypeError):
            signature_str = "(...)"

    raw_doc = ""
    try:
        raw_doc = inspect.getdoc(obj) or ""
    except Exception:
        raw_doc = ""

    # Clean & trim docstring while keeping summary + parameter explanations
    if len(raw_doc) > MAX_DOC_CHARS:
        raw_doc = raw_doc[:MAX_DOC_CHARS].rstrip() + "\n..."

    # Some C builtins put their signature in the first line of __doc__ (e.g., "len(obj, /)")
    if (not params or signature_str == "(...)") and raw_doc:
        first_line = raw_doc.splitlines()[0].strip()
        m = re.match(r"^[A-Za-z_]\w*\(([^)]*)\)(?:\s*->\s*(.+))?$", first_line)
        if m:
            signature_str = f"({m.group(1)})"
            if m.group(2) and not return_type:
                return_type = m.group(2).strip()
            if not params and m.group(1).strip():
                for chunk in m.group(1).split(","):
                    c = chunk.strip()
                    if not c or c in ("/", "*"):
                        continue
                    eq_parts = c.split("=", 1)
                    pname = eq_parts[0].strip()
                    pdef = eq_parts[1].strip() if len(eq_parts) > 1 else None
                    params.append({
                        "name": pname,
                        "annotation": None,
                        "default": pdef,
                        "kind": "positional_or_keyword",
                    })

    summary = ""
    if raw_doc:
        paragraphs = [p.strip() for p in raw_doc.split("\n\n") if p.strip()]
        if paragraphs:
            summary = paragraphs[0].replace("\n", " ")
            if len(summary) > 220:
                summary = summary[:217] + "..."

    detail = signature_str if signature_str else ""
    if not detail and not callable(obj):
        try:
            detail = type(obj).__name__
        except Exception:
            detail = kind

    return {
        "kind": kind,
        "detail": detail,
        "signature": signature_str,
        "return_type": return_type,
        "params": params,
        "summary": summary,
        "doc": raw_doc,
    }


def _parse_ast_tolerant(code: str, line: int) -> ast.Module | None:
    """Parse Python AST, falling back to patching the active incomplete line."""
    try:
        return ast.parse(code)
    except SyntaxError:
        lines = code.splitlines()
        if 1 <= line <= len(lines):
            idx = line - 1
            cur = lines[idx]
            indent = cur[: len(cur) - len(cur.lstrip(" \t"))]
            patched_lines = list(lines)
            patched_lines[idx] = f"{indent}pass"
            try:
                return ast.parse("\n".join(patched_lines))
            except SyntaxError:
                pass
        # Second fallback: drop lines around syntax errors greedily once
        return None


def _collect_ast_symbols(
    tree: ast.Module | None, code: str
) -> dict[str, Any]:
    """Collect imports, local functions, classes, methods, and inferred variable types."""
    imports: dict[str, str] = {}
    import_locs: dict[str, tuple[int, int]] = {}
    functions: dict[str, dict[str, Any]] = {}
    classes: dict[str, dict[str, Any]] = {}
    variables: dict[str, str | None] = {}  # var_name -> inferred type/module expression
    var_locs: dict[str, tuple[int, int]] = {}

    if tree is not None:
        for node in tree.body:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    local_name = alias.asname or alias.name.split(".")[0]
                    imports[local_name] = alias.name.split(".")[0] if not alias.asname else alias.name
                    import_locs[local_name] = (node.lineno, node.col_offset)
            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    for alias in node.names:
                        if alias.name == "*":
                            continue
                        local_name = alias.asname or alias.name
                        imports[local_name] = f"{node.module}.{alias.name}"
                        import_locs[local_name] = (node.lineno, node.col_offset)
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                finfo = _extract_ast_function(node)
                finfo["line"] = node.lineno
                finfo["col"] = node.col_offset
                functions[node.name] = finfo
            elif isinstance(node, ast.ClassDef):
                methods: dict[str, dict[str, Any]] = {}
                attrs: dict[str, str | None] = {}
                attr_locs: dict[str, tuple[int, int]] = {}
                for item in node.body:
                    if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        minfo = _extract_ast_function(item, skip_self=True)
                        minfo["line"] = item.lineno
                        minfo["col"] = item.col_offset
                        methods[item.name] = minfo
                        for sub in ast.walk(item):
                            if isinstance(sub, ast.Assign):
                                for tgt in sub.targets:
                                    if (
                                        isinstance(tgt, ast.Attribute)
                                        and isinstance(tgt.value, ast.Name)
                                        and tgt.value.id == "self"
                                    ):
                                        attrs[tgt.attr] = _infer_expr_type(sub.value)
                                        attr_locs[tgt.attr] = (tgt.lineno, tgt.col_offset)
                    elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
                        attrs[item.target.id] = _safe_unparse(item.annotation)
                        attr_locs[item.target.id] = (item.lineno, item.col_offset)
                classes[node.name] = {
                    "doc": ast.get_docstring(node) or "",
                    "methods": methods,
                    "attrs": attrs,
                    "attr_locs": attr_locs,
                    "bases": [_safe_unparse(b) for b in node.bases],
                    "line": node.lineno,
                    "col": node.col_offset,
                }
            elif isinstance(node, ast.Assign):
                inferred = _infer_expr_type(node.value)
                for tgt in node.targets:
                    if isinstance(tgt, ast.Name):
                        variables[tgt.id] = inferred
                        var_locs[tgt.id] = (tgt.lineno, tgt.col_offset)
            elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                variables[node.target.id] = _safe_unparse(node.annotation) or _infer_expr_type(
                    node.value
                )
                var_locs[node.target.id] = (node.lineno, node.col_offset)
    else:
        # Regex fallback when file has syntax errors elsewhere
        for line_txt in code.splitlines():
            s = line_txt.strip()
            m_imp = re.match(r"^import\s+(.+)$", s)
            if m_imp:
                for seg in m_imp.group(1).split(","):
                    part = seg.strip()
                    m_as = re.match(r"^([A-Za-z_][\w.]*)\s+as\s+([A-Za-z_]\w*)$", part)
                    if m_as:
                        imports[m_as.group(2)] = m_as.group(1)
                    elif re.match(r"^[A-Za-z_][\w.]*$", part):
                        top = part.split(".")[0]
                        imports[top] = top
                continue
            m_from = re.match(r"^from\s+([A-Za-z_][\w.]*)\s+import\s+(.+)$", s)
            if m_from:
                mod = m_from.group(1)
                for seg in m_from.group(2).split(","):
                    part = seg.strip()
                    m_as = re.match(r"^([A-Za-z_]\w*)\s+as\s+([A-Za-z_]\w*)$", part)
                    if m_as:
                        imports[m_as.group(2)] = f"{mod}.{m_as.group(1)}"
                    elif re.match(r"^[A-Za-z_]\w*$", part):
                        imports[part] = f"{mod}.{part}"

    return {
        "imports": imports,
        "import_locs": import_locs,
        "functions": functions,
        "classes": classes,
        "variables": variables,
        "var_locs": var_locs,
    }


def _extract_ast_function(
    node: ast.FunctionDef | ast.AsyncFunctionDef, skip_self: bool = False
) -> dict[str, Any]:
    params: list[dict[str, Any]] = []
    args = node.args
    pos_args = list(args.posonlyargs) + list(args.args)
    defaults = [None] * (len(pos_args) - len(args.defaults)) + list(args.defaults)
    for arg, default_node in zip(pos_args, defaults):
        if skip_self and arg.arg in ("self", "cls"):
            continue
        params.append({
            "name": arg.arg,
            "annotation": _safe_unparse(arg.annotation),
            "default": _safe_unparse(default_node),
            "kind": "positional_or_keyword",
        })
    if args.vararg:
        params.append({
            "name": f"*{args.vararg.arg}",
            "annotation": _safe_unparse(args.vararg.annotation),
            "default": None,
            "kind": "var_positional",
        })
    for arg, default_node in zip(args.kwonlyargs, args.kw_defaults):
        params.append({
            "name": arg.arg,
            "annotation": _safe_unparse(arg.annotation),
            "default": _safe_unparse(default_node),
            "kind": "keyword_only",
        })
    if args.kwarg:
        params.append({
            "name": f"**{args.kwarg.arg}",
            "annotation": _safe_unparse(args.kwarg.annotation),
            "default": None,
            "kind": "var_keyword",
        })

    ret = _safe_unparse(node.returns)
    sig_parts = []
    for p in params:
        piece = p["name"]
        if p["annotation"]:
            piece += f": {p['annotation']}"
        if p["default"]:
            piece += f" = {p['default']}"
        sig_parts.append(piece)
    sig_str = f"({', '.join(sig_parts)})" + (f" -> {ret}" if ret else "")
    doc = ast.get_docstring(node) or ""
    summary = doc.split("\n\n")[0].replace("\n", " ") if doc else ""
    return {
        "kind": "method" if skip_self else "function",
        "detail": sig_str,
        "signature": sig_str,
        "return_type": ret,
        "params": params,
        "summary": summary[:220],
        "doc": doc[:MAX_DOC_CHARS],
    }


def _infer_expr_type(node: ast.AST | None) -> str | None:
    if node is None:
        return None
    if isinstance(node, ast.Constant):
        return type(node.value).__name__
    if isinstance(node, ast.List) or isinstance(node, ast.ListComp):
        return "list"
    if isinstance(node, ast.Dict) or isinstance(node, ast.DictComp):
        return "dict"
    if isinstance(node, ast.Set) or isinstance(node, ast.SetComp):
        return "set"
    if isinstance(node, ast.Tuple):
        return "tuple"
    if isinstance(node, ast.JoinedStr):
        return "str"
    if isinstance(node, ast.Call):
        return _safe_unparse(node.func)
    if isinstance(node, ast.Name):
        return node.id
    return None


def _resolve_dotted_object(
    chain: str, symbols: dict[str, Any]
) -> tuple[Any, str | None]:
    """
    Resolve a dotted chain like 'np.linalg', 'os.path', 'Path', or a variable
    of inferred type 'str' / 'list' / 'pathlib.Path' into a live Python object.
    Returns (runtime_obj, local_class_name_if_any).
    """
    parts = [p for p in chain.split(".") if p]
    if not parts:
        return None, None

    root = parts[0]
    rest = parts[1:]

    # 1. Local AST class?
    if root in symbols["classes"] and not rest:
        return None, root

    # 2. Variable with inferred type?
    if root in symbols["variables"]:
        inferred = symbols["variables"][root]
        if inferred:
            if inferred in BUILTIN_TYPES:
                obj: Any = BUILTIN_TYPES[inferred]
                for attr in rest:
                    obj = getattr(obj, attr, None)
                    if obj is None:
                        break
                if obj is not None:
                    return obj, None
            if inferred in symbols["classes"]:
                if not rest:
                    return None, inferred
                return None, f"{inferred}.{rest[0]}"
            # e.g. inferred == "Path" or "np.array"
            inf_parts = inferred.split(".")
            inf_root = symbols["imports"].get(inf_parts[0], inf_parts[0])
            resolved_inf = ".".join([inf_root] + inf_parts[1:] + rest)
            obj = _import_and_traverse(resolved_inf)
            if obj is not None:
                return obj, None

    # 3. Direct import alias?
    if root in symbols["imports"]:
        mapped = symbols["imports"][root]
        obj = _import_and_traverse(".".join([mapped] + rest))
        if obj is not None:
            return obj, None

    # 4. Builtin type / object (e.g., str, list, dict, Exception)?
    if hasattr(builtins, root):
        obj = getattr(builtins, root)
        for attr in rest:
            obj = getattr(obj, attr, None)
            if obj is None:
                break
        if obj is not None:
            return obj, None

    # 5. Direct importable module path (e.g., os.path, json, math)?
    obj = _import_and_traverse(chain)
    return obj, None


def _import_and_traverse(dotted: str) -> Any:
    parts = [p for p in dotted.split(".") if p]
    if not parts:
        return None

    # Try importing longest prefix as module, then getattr remaining attributes
    for split_idx in range(len(parts), 0, -1):
        mod_name = ".".join(parts[:split_idx])
        try:
            mod = importlib.import_module(mod_name)
            obj: Any = mod
            for attr in parts[split_idx:]:
                obj = getattr(obj, attr)
            return obj
        except Exception:
            continue
    return None


def _setup_sys_path(file_path: str | None, project_root: str | None) -> None:
    candidates = []
    if file_path:
        d = os.path.dirname(os.path.abspath(file_path))
        if d:
            candidates.append(d)
    if project_root and os.path.isdir(project_root):
        candidates.append(os.path.abspath(project_root))
        src_dir = os.path.join(project_root, "src")
        if os.path.isdir(src_dir):
            candidates.append(src_dir)
    for c in reversed(candidates):
        if c not in sys.path:
            sys.path.insert(0, c)


def _complete_members(
    chain: str, prefix: str, symbols: dict[str, Any]
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    include_private = prefix.startswith("_")
    pref_lower = prefix.lower()

    # Special handling for `self.` inside any class (collect all AST class methods & attrs)
    if chain == "self":
        seen: set[str] = set()
        for cls_info in symbols["classes"].values():
            for mname, minfo in cls_info["methods"].items():
                if mname in seen or (not include_private and mname.startswith("_")):
                    continue
                if pref_lower and not mname.lower().startswith(pref_lower):
                    continue
                seen.add(mname)
                items.append({"label": mname, **minfo})
            for aname, atype in cls_info["attrs"].items():
                if aname in seen or (not include_private and aname.startswith("_")):
                    continue
                if pref_lower and not aname.lower().startswith(pref_lower):
                    continue
                seen.add(aname)
                items.append({
                    "label": aname,
                    "kind": "property",
                    "detail": atype or "self attr",
                    "signature": None,
                    "return_type": atype,
                    "params": [],
                    "summary": f"Instance attribute `self.{aname}`" + (f": `{atype}`" if atype else ""),
                    "doc": "",
                })
        return items[:MAX_COMPLETIONS]

    obj, local_cls = _resolve_dotted_object(chain, symbols)
    if local_cls and local_cls in symbols["classes"]:
        cls_info = symbols["classes"][local_cls]
        for mname, minfo in cls_info["methods"].items():
            if not include_private and mname.startswith("_"):
                continue
            if pref_lower and not mname.lower().startswith(pref_lower):
                continue
            items.append({"label": mname, **minfo})
        for aname, atype in cls_info["attrs"].items():
            if not include_private and aname.startswith("_"):
                continue
            if pref_lower and not aname.lower().startswith(pref_lower):
                continue
            items.append({
                "label": aname,
                "kind": "property",
                "detail": atype or "attr",
                "signature": None,
                "return_type": atype,
                "params": [],
                "summary": f"Attribute `{local_cls}.{aname}`",
                "doc": "",
            })
        return items[:MAX_COMPLETIONS]

    if obj is None:
        return []

    try:
        member_names = dir(obj)
    except Exception:
        return []

    # Sort: prefix matches starting with exact case first, then case-insensitive
    filtered_names = []
    for name in member_names:
        if not include_private and name.startswith("_"):
            continue
        if pref_lower and pref_lower not in name.lower():
            continue
        filtered_names.append(name)

    filtered_names.sort(
        key=lambda n: (
            0 if n.startswith(prefix) else 1 if n.lower().startswith(pref_lower) else 2,
            n.lower(),
        )
    )

    for name in filtered_names[:MAX_COMPLETIONS]:
        try:
            member = inspect.getattr_static(obj, name)
        except Exception:
            try:
                member = getattr(obj, name)
            except Exception:
                continue
        meta = _extract_runtime_metadata(member, name)
        items.append({"label": name, **meta})

    return items


def _complete_identifiers(
    prefix: str, symbols: dict[str, Any]
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    pref_lower = prefix.lower()

    def matches(name: str) -> bool:
        if not pref_lower:
            return True
        return pref_lower in name.lower()

    # 1. Local functions
    for fname, finfo in symbols["functions"].items():
        if matches(fname):
            seen.add(fname)
            items.append({"label": fname, **finfo})

    # 2. Local classes
    for cname, cinfo in symbols["classes"].items():
        if matches(cname):
            seen.add(cname)
            init_meta = cinfo["methods"].get("__init__")
            sig = init_meta["signature"] if init_meta else "()"
            params = init_meta["params"] if init_meta else []
            doc = cinfo["doc"] or (init_meta["doc"] if init_meta else "")
            items.append({
                "label": cname,
                "kind": "class",
                "detail": sig,
                "signature": sig,
                "return_type": cname,
                "params": params,
                "summary": doc.split("\n\n")[0].replace("\n", " ")[:220] if doc else f"class {cname}",
                "doc": doc[:MAX_DOC_CHARS],
            })

    # 3. Imported aliases (resolve live runtime docs!)
    for alias, mod_path in symbols["imports"].items():
        if alias in seen or not matches(alias):
            continue
        seen.add(alias)
        obj = _import_and_traverse(mod_path)
        if obj is not None:
            meta = _extract_runtime_metadata(obj, alias)
            items.append({"label": alias, **meta})
        else:
            items.append({
                "label": alias,
                "kind": "module",
                "detail": mod_path,
                "signature": None,
                "return_type": None,
                "params": [],
                "summary": f"Imported symbol `{mod_path}`",
                "doc": "",
            })

    # 4. Local variables
    for vname, vtype in symbols["variables"].items():
        if vname in seen or not matches(vname):
            continue
        seen.add(vname)
        items.append({
            "label": vname,
            "kind": "variable",
            "detail": vtype or "variable",
            "signature": None,
            "return_type": vtype,
            "params": [],
            "summary": f"Local variable `{vname}`" + (f": `{vtype}`" if vtype else ""),
            "doc": "",
        })

    # 5. Live Python Builtins (len, print, open, enumerate, zip, range, Exception, etc.)
    for bname in dir(builtins):
        if bname.startswith("_") or bname in seen or not matches(bname):
            continue
        bobj = getattr(builtins, bname, None)
        if bobj is None:
            continue
        seen.add(bname)
        meta = _extract_runtime_metadata(bobj, bname)
        items.append({"label": bname, **meta})

    # 6. Python Keywords
    for kw in keyword.kwlist:
        if kw in seen or not matches(kw):
            continue
        seen.add(kw)
        items.append({
            "label": kw,
            "kind": "keyword",
            "detail": "keyword",
            "signature": None,
            "return_type": None,
            "params": [],
            "summary": f"Python keyword `{kw}`",
            "doc": "",
        })

    items.sort(
        key=lambda it: (
            0 if it["label"].startswith(prefix) else 1 if it["label"].lower().startswith(pref_lower) else 2,
            0 if it["kind"] in ("function", "class", "module", "variable") else 1,
            it["label"].lower(),
        )
    )
    return items[:MAX_COMPLETIONS]


def _extract_call_context(before_cursor: str) -> tuple[str, int] | None:
    """If cursor is inside `func(a, b, `, return (`func`, active_param_index)."""
    depth = 0
    commas = 0
    in_str: str | None = None
    escape = False
    for idx in range(len(before_cursor) - 1, -1, -1):
        ch = before_cursor[idx]
        if escape:
            escape = False
            continue
        if ch == "\\":
            escape = True
            continue
        if in_str:
            if ch == in_str:
                in_str = None
            continue
        if ch in ("'", '"'):
            in_str = ch
            continue
        if ch in (")", "]", "}"):
            depth += 1
        elif ch in ("(", "[", "{"):
            if depth == 0:
                if ch == "(":
                    callee_chunk = before_cursor[:idx]
                    m = re.search(r"([A-Za-z_][\w.]*)$", callee_chunk)
                    if m:
                        return m.group(1), commas
                return None
            depth -= 1
        elif ch == "," and depth == 0:
            commas += 1
    return None


def _resolve_symbol_doc(expr: str, symbols: dict[str, Any]) -> dict[str, Any] | None:
    if not expr:
        return None
    if expr in symbols["functions"]:
        return {"name": expr, **symbols["functions"][expr]}
    if expr in symbols["classes"]:
        cinfo = symbols["classes"][expr]
        init_meta = cinfo["methods"].get("__init__")
        return {
            "name": expr,
            "kind": "class",
            "detail": init_meta["signature"] if init_meta else "()",
            "signature": init_meta["signature"] if init_meta else "()",
            "return_type": expr,
            "params": init_meta["params"] if init_meta else [],
            "summary": cinfo["doc"][:220] if cinfo["doc"] else f"class {expr}",
            "doc": cinfo["doc"] or (init_meta["doc"] if init_meta else ""),
        }
    obj, _ = _resolve_dotted_object(expr, symbols)
    if obj is not None:
        meta = _extract_runtime_metadata(obj, expr.split(".")[-1])
        return {"name": expr, **meta}
    return None


def _collect_loaded_names(node: ast.AST) -> set[str]:
    names: set[str] = set()
    for sub in ast.walk(node):
        if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load):
            names.add(sub.id)
    return names


def _check_block_unreachable(stmts: list[ast.stmt], warnings: list[dict[str, Any]]) -> None:
    for idx, stmt in enumerate(stmts):
        if isinstance(stmt, (ast.Return, ast.Raise, ast.Break, ast.Continue)) and idx + 1 < len(stmts):
            nxt = stmts[idx + 1]
            warnings.append({
                "line": nxt.lineno,
                "col": max(0, nxt.col_offset),
                "end_line": getattr(nxt, "end_lineno", nxt.lineno) or nxt.lineno,
                "end_col": max(1, getattr(nxt, "end_col_offset", nxt.col_offset + 6) or (nxt.col_offset + 6)),
                "message": "Unreachable code after control-flow statement",
                "severity": "warning",
            })
            break
        # Recurse into child statement blocks
        for attr in ("body", "orelse", "finalbody"):
            child = getattr(stmt, attr, None)
            if isinstance(child, list) and child:
                _check_block_unreachable(child, warnings)
        if isinstance(stmt, ast.Try):
            for handler in stmt.handlers:
                _check_block_unreachable(handler.body, warnings)


def _check_diagnostics(code: str, file_path: str | None) -> list[dict[str, Any]]:
    diagnostics: list[dict[str, Any]] = []
    try:
        compile(code, file_path or "<buffer>", "exec")
    except SyntaxError as exc:
        diagnostics.append({
            "line": exc.lineno or 1,
            "col": max(0, (exc.offset or 1) - 1),
            "end_line": exc.end_lineno or exc.lineno or 1,
            "end_col": max(0, (exc.end_offset or (exc.offset or 1) + 1) - 1),
            "message": exc.msg or "SyntaxError",
            "severity": "error",
        })
        return diagnostics
    except Exception:
        return diagnostics

    try:
        tree = ast.parse(code)
    except Exception:
        return diagnostics

    lines = code.splitlines()

    # Collect __all__ exports if defined
    all_exports: set[str] = set()
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for tgt in node.targets:
                if isinstance(tgt, ast.Name) and tgt.id == "__all__":
                    if isinstance(node.value, (ast.List, ast.Tuple, ast.Set)):
                        for elt in node.value.elts:
                            if isinstance(elt, ast.Constant) and isinstance(elt.value, str):
                                all_exports.add(elt.value)

    # 1. Unused module-level imports
    loaded_global = _collect_loaded_names(tree)
    for node in tree.body:
        if isinstance(node, ast.Import):
            for alias in node.names:
                local_name = alias.asname or alias.name.split(".")[0]
                if (
                    local_name
                    and not local_name.startswith("_")
                    and local_name not in all_exports
                    and local_name not in loaded_global
                ):
                    ln_txt = lines[node.lineno - 1] if 1 <= node.lineno <= len(lines) else ""
                    idx = ln_txt.find(local_name)
                    c_start = idx if idx >= 0 else node.col_offset
                    diagnostics.append({
                        "line": node.lineno,
                        "col": c_start,
                        "end_line": node.lineno,
                        "end_col": c_start + len(local_name),
                        "message": f"Unused import '{local_name}'",
                        "severity": "warning",
                    })
        elif isinstance(node, ast.ImportFrom):
            if node.module == "__future__":
                continue
            for alias in node.names:
                if alias.name == "*":
                    continue
                local_name = alias.asname or alias.name
                if (
                    local_name
                    and not local_name.startswith("_")
                    and local_name not in all_exports
                    and local_name not in loaded_global
                ):
                    ln_txt = lines[node.lineno - 1] if 1 <= node.lineno <= len(lines) else ""
                    idx = ln_txt.find(local_name)
                    c_start = idx if idx >= 0 else node.col_offset
                    diagnostics.append({
                        "line": node.lineno,
                        "col": c_start,
                        "end_line": node.lineno,
                        "end_col": c_start + len(local_name),
                        "message": f"Unused import '{local_name}' from '{node.module or ''}'",
                        "severity": "warning",
                    })

    # 2. Walk AST for local warnings (unused locals, bare except, mutable defaults, duplicate dict keys)
    _check_block_unreachable(tree.body, diagnostics)

    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            # Mutable default arguments
            all_defaults = list(node.args.defaults) + [d for d in node.args.kw_defaults if d is not None]
            for dflt in all_defaults:
                if isinstance(dflt, (ast.List, ast.Dict, ast.Set)):
                    diagnostics.append({
                        "line": dflt.lineno,
                        "col": max(0, dflt.col_offset),
                        "end_line": getattr(dflt, "end_lineno", dflt.lineno) or dflt.lineno,
                        "end_col": getattr(dflt, "end_col_offset", dflt.col_offset + 2) or (dflt.col_offset + 2),
                        "message": f"Mutable default argument in function '{node.name}'",
                        "severity": "warning",
                    })

            # Unused local variables inside function (direct function body/nested blocks, skipping nested defs)
            fn_loads: set[str] = set()
            assigned: dict[str, tuple[int, int, int]] = {}
            has_global_or_nonlocal: set[str] = set()
            for sub in ast.walk(node):
                if isinstance(sub, ast.Name):
                    if isinstance(sub.ctx, (ast.Load, ast.Del)):
                        fn_loads.add(sub.id)
                    elif isinstance(sub.ctx, ast.Store):
                        # Only record direct simple assignments; skip tuple-unpacked/loop vars cleanly if named '_'
                        if not sub.id.startswith("_") and sub.id not in assigned:
                            assigned[sub.id] = (
                                sub.lineno,
                                max(0, sub.col_offset),
                                getattr(sub, "end_col_offset", sub.col_offset + len(sub.id)) or (sub.col_offset + len(sub.id)),
                            )
                elif isinstance(sub, (ast.Global, ast.Nonlocal)):
                    has_global_or_nonlocal.update(sub.names)

            for vname, (ln, c0, c1) in assigned.items():
                if vname in has_global_or_nonlocal:
                    continue
                if vname not in fn_loads:
                    diagnostics.append({
                        "line": ln,
                        "col": c0,
                        "end_line": ln,
                        "end_col": c1,
                        "message": f"Local variable '{vname}' is assigned but never used",
                        "severity": "warning",
                    })

        elif isinstance(node, ast.ExceptHandler) and node.type is None:
            diagnostics.append({
                "line": node.lineno,
                "col": max(0, node.col_offset),
                "end_line": node.lineno,
                "end_col": max(0, node.col_offset) + 7,
                "message": "Bare 'except:' catches BaseException; consider 'except Exception:'",
                "severity": "warning",
            })

        elif isinstance(node, ast.Dict):
            seen_keys: set[Any] = set()
            for k in node.keys:
                if isinstance(k, ast.Constant):
                    key_id = (type(k.value), k.value)
                    if key_id in seen_keys:
                        diagnostics.append({
                            "line": k.lineno,
                            "col": max(0, k.col_offset),
                            "end_line": getattr(k, "end_lineno", k.lineno) or k.lineno,
                            "end_col": getattr(k, "end_col_offset", k.col_offset + 3) or (k.col_offset + 3),
                            "message": f"Duplicate dictionary key {k.value!r}",
                            "severity": "warning",
                        })
                    else:
                        seen_keys.add(key_id)

    diagnostics.sort(key=lambda d: (d["line"], d["col"], 0 if d["severity"] == "error" else 1))
    return diagnostics


def _extract_symbol_at(code: str, line: int, col: int) -> tuple[str, str]:
    """Return (dotted_expr, leaf_identifier) at the given 1-based line & 0-based col."""
    lines = code.splitlines()
    cur_line = lines[line - 1] if 1 <= line <= len(lines) else ""
    before = cur_line[:col]
    after = cur_line[col:]
    left_m = re.search(r"([A-Za-z_][\w.]*)$", before)
    right_m = re.match(r"^([A-Za-z_]\w*)", after)
    dotted = ""
    if left_m:
        dotted = left_m.group(1) + (right_m.group(1) if right_m else "")
    elif right_m:
        dotted = right_m.group(1)

    leaf_left = re.search(r"([A-Za-z_]\w*)$", before)
    leaf = (leaf_left.group(1) if leaf_left else "") + (right_m.group(1) if right_m else "")
    return dotted, leaf


def _iter_project_python_files(
    project_root: str | None, current_file: str | None, max_files: int = 500
) -> list[str]:
    files: list[str] = []
    if current_file and os.path.isfile(current_file):
        files.append(os.path.abspath(current_file))
    if not project_root or not os.path.isdir(project_root):
        return files
    ignore = {".git", ".venv", "venv", "env", "node_modules", "__pycache__", "target", "dist", "build"}
    for root, dirs, filenames in os.walk(project_root):
        dirs[:] = [d for d in dirs if d not in ignore and not d.startswith(".")]
        for fname in filenames:
            if fname.endswith((".py", ".pyi")):
                full = os.path.abspath(os.path.join(root, fname))
                if full not in files:
                    files.append(full)
                    if len(files) >= max_files:
                        return files
    return files


def _make_location(
    file_path: str,
    line_num: int,
    col_num: int,
    kind: str,
    project_root: str | None = None,
    preview: str | None = None,
) -> dict[str, Any]:
    rel = file_path
    if project_root:
        try:
            rel = os.path.relpath(file_path, project_root)
        except Exception:
            rel = file_path
    if preview is None and os.path.isfile(file_path):
        try:
            with open(file_path, "r", encoding="utf-8", errors="replace") as fh:
                all_lines = fh.read().splitlines()
                if 1 <= line_num <= len(all_lines):
                    preview = all_lines[line_num - 1].strip()
        except Exception:
            preview = ""
    return {
        "file_path": file_path,
        "relative_path": rel,
        "line": line_num,
        "col": col_num,
        "kind": kind,
        "preview": (preview or "")[:180],
    }


def _find_references_in_text(
    text: str, symbol_name: str, file_path: str, project_root: str | None
) -> list[dict[str, Any]]:
    refs: list[dict[str, Any]] = []
    if not symbol_name:
        return refs
    lines = text.splitlines()
    try:
        tokens = tokenize.generate_tokens(io.StringIO(text).readline)
        for tok in tokens:
            if tok.type == tokenize.NAME and tok.string == symbol_name:
                lnum, cnum = tok.start
                preview = lines[lnum - 1].strip() if 1 <= lnum <= len(lines) else ""
                refs.append({
                    "file_path": file_path,
                    "relative_path": (
                        os.path.relpath(file_path, project_root)
                        if project_root and file_path.startswith(os.path.abspath(project_root))
                        else file_path
                    ),
                    "line": lnum,
                    "col": cnum,
                    "kind": "reference",
                    "preview": preview[:180],
                })
    except Exception:
        pattern = re.compile(rf"\b{re.escape(symbol_name)}\b")
        for idx, ltxt in enumerate(lines, start=1):
            for m in pattern.finditer(ltxt):
                refs.append({
                    "file_path": file_path,
                    "relative_path": file_path,
                    "line": idx,
                    "col": m.start(),
                    "kind": "reference",
                    "preview": ltxt.strip()[:180],
                })
    return refs


def _stub_cache_dir() -> str:
    py_tag = f"py{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}-v2"
    candidates = [
        os.path.join(os.path.expanduser("~"), ".pyre-ide", "python_stubs", py_tag),
        os.path.join(tempfile.gettempdir(), "pyre-ide-stubs", py_tag),
    ]
    for base in candidates:
        try:
            os.makedirs(base, exist_ok=True)
            probe = os.path.join(base, ".write_test")
            with open(probe, "w", encoding="utf-8") as fh:
                fh.write("")
            os.remove(probe)
            return base
        except Exception:
            continue
    return tempfile.gettempdir()


def _render_stub_callable(name: str, obj: Any, indent: str = "", self_param: bool = False) -> list[str]:
    meta = _extract_runtime_metadata(obj, name)
    params = meta.get("params") or []
    sig_parts: list[str] = ["self"] if self_param else []
    seen_kw = False
    for p in params:
        pname = p["name"]
        if pname in ("/", "*"):
            continue
        if pname == "self" and self_param:
            continue
        clean_pname = pname.lstrip("*")
        if not clean_pname.isidentifier() or keyword.iskeyword(clean_pname):
            continue
        piece = pname
        if p.get("annotation"):
            ann = str(p["annotation"]).strip()
            if ann and "<" not in ann and "\n" not in ann:
                piece += f": {ann}"
        if p.get("default") is not None:
            df = str(p["default"]).strip()
            if "<" in df or "\n" in df or len(df) > 40:
                df = "..."
            piece += f" = {df}"
        if p.get("kind") == "keyword_only" and not seen_kw and not any(x.startswith("*") for x in sig_parts):
            sig_parts.append("*")
            seen_kw = True
        sig_parts.append(piece)

    ret = meta.get("return_type") or "Any"
    if not isinstance(ret, str) or "<" in ret or "\n" in ret:
        ret = "Any"
    lines = [f"{indent}def {name}({', '.join(sig_parts)}) -> {ret}:"]
    doc = (meta.get("doc") or "").strip()
    if doc:
        safe_doc = doc.replace("\\", "\\\\").replace('"""', '\\"\\"\\"')
        lines.append(f'{indent}    """')
        for dline in safe_doc.splitlines():
            lines.append(f"{indent}    {dline}".rstrip())
        lines.append(f'{indent}    """')
    lines.append(f"{indent}    ...")
    lines.append("")
    return lines


def _generate_module_stub(mod_name: str, mod_obj: Any) -> tuple[str, dict[str, int]]:
    """
    Generate or load a Python .pyi stub file for built-in / C-extension modules
    (like builtins, math, sys) and return (stub_path, symbol_line_map).
    """
    safe_name = re.sub(r"[^A-Za-z0-9_.]", "_", mod_name or "builtins")
    stub_path = os.path.join(_stub_cache_dir(), f"{safe_name}.pyi")

    if not os.path.isfile(stub_path):
        out_lines: list[str] = [
            f'"""Runtime Python stub definitions for `{mod_name}` (Python {sys.version.split()[0]})."""',
            "",
            "from typing import Any",
            "",
        ]
        try:
            names = sorted(dir(mod_obj))
        except Exception:
            names = []

        # Constants / simple values first, then functions, then classes
        for attr_name in names:
            if not attr_name.isidentifier() or keyword.iskeyword(attr_name):
                continue
            if attr_name.startswith("__") and attr_name not in ("__build_class__",):
                continue
            try:
                val = getattr(mod_obj, attr_name)
            except Exception:
                continue
            if inspect.ismodule(val):
                continue
            if inspect.isclass(val):
                doc = ""
                try:
                    doc = (inspect.getdoc(val) or "").strip()
                except Exception:
                    pass
                out_lines.append(f"class {attr_name}:")
                if doc:
                    safe_doc = doc.replace("\\", "\\\\").replace('"""', '\\"\\"\\"')
                    out_lines.append('    """')
                    for dline in safe_doc.splitlines():
                        out_lines.append(f"    {dline}".rstrip())
                    out_lines.append('    """')
                method_count = 0
                for mname in sorted(dir(val)):
                    if not mname.isidentifier() or keyword.iskeyword(mname):
                        continue
                    if mname.startswith("_") and mname not in ("__init__", "__len__", "__iter__", "__next__", "__getitem__", "__setitem__", "__contains__", "__str__", "__repr__"):
                        continue
                    try:
                        mval = inspect.getattr_static(val, mname)
                    except Exception:
                        continue
                    if callable(mval) or inspect.ismethoddescriptor(mval) or inspect.isroutine(mval):
                        out_lines.extend(_render_stub_callable(mname, mval, indent="    ", self_param=True))
                        method_count += 1
                if method_count == 0 and not doc:
                    out_lines.append("    ...")
                out_lines.append("")
            elif callable(val) or inspect.isbuiltin(val) or inspect.isroutine(val):
                out_lines.extend(_render_stub_callable(attr_name, val, indent="", self_param=False))
            else:
                tname = type(val).__name__
                out_lines.append(f"{attr_name}: {tname}")

        out_lines.append("")
        try:
            with open(stub_path, "w", encoding="utf-8") as fh:
                fh.write("\n".join(out_lines))
        except Exception:
            pass

    line_map: dict[str, int] = {}
    try:
        src = open(stub_path, "r", encoding="utf-8", errors="replace").read()
        try:
            tree = ast.parse(src)
            for node in tree.body:
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    line_map[node.name] = node.lineno
                    if isinstance(node, ast.ClassDef):
                        for sub in node.body:
                            if isinstance(sub, (ast.FunctionDef, ast.AsyncFunctionDef)):
                                line_map[f"{node.name}.{sub.name}"] = sub.lineno
                elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                    line_map[node.target.id] = node.lineno
        except SyntaxError:
            cur_cls: str | None = None
            for idx, ltxt in enumerate(src.splitlines(), start=1):
                m_top = re.match(r"^(?:class|def)\s+([A-Za-z_]\w*)\b", ltxt)
                if m_top:
                    sym = m_top.group(1)
                    line_map[sym] = idx
                    cur_cls = sym if ltxt.startswith("class ") else None
                    continue
                m_sub = re.match(r"^    def\s+([A-Za-z_]\w*)\b", ltxt)
                if m_sub and cur_cls:
                    line_map[f"{cur_cls}.{m_sub.group(1)}"] = idx
    except Exception:
        pass

    return stub_path, line_map


def _resolve_external_object_location(
    obj: Any, dotted: str, project_root: str | None
) -> dict[str, Any] | None:
    """Resolve an imported or builtin runtime Python object to its real .py or .pyi stub file."""
    try:
        target_obj = inspect.unwrap(obj)
    except Exception:
        target_obj = obj

    # 1. Try real Python source file first (.py on disk: stdlib, site-packages, project)
    src_candidates: list[Any] = [target_obj, obj]
    owner_cls = getattr(target_obj, "__objclass__", None)
    if owner_cls is not None:
        src_candidates.append(owner_cls)

    for candidate in src_candidates:
        try:
            src_file = inspect.getsourcefile(candidate)
            if not src_file:
                f = inspect.getfile(candidate)
                if f and f.endswith((".py", ".pyi")) and os.path.isfile(f):
                    src_file = f
            if src_file and os.path.isfile(src_file):
                try:
                    _, start_line = inspect.getsourcelines(candidate)
                except Exception:
                    start_line = 1
                return _make_location(
                    os.path.abspath(src_file),
                    max(1, start_line),
                    0,
                    "definition",
                    project_root,
                )
        except Exception:
            continue

    # 2. C-builtin / frozen module / C method descriptor -> materialize readable .pyi stub file
    mod_name: str | None = None
    symbol_key: str = dotted.split(".")[-1]

    if inspect.ismodule(target_obj):
        mod_name = getattr(target_obj, "__name__", None) or dotted
        mod_obj = target_obj
        symbol_key = ""
    elif owner_cls is not None:
        mod_name = getattr(owner_cls, "__module__", None) or "builtins"
        mod_obj = sys.modules.get(mod_name) or _import_and_traverse(mod_name) or builtins
        symbol_key = f"{getattr(owner_cls, '__name__', '')}.{getattr(target_obj, '__name__', dotted.split('.')[-1])}"
    else:
        mod_name = getattr(target_obj, "__module__", None)
        if not mod_name and hasattr(builtins, symbol_key):
            mod_name = "builtins"
        if not mod_name and "." in dotted:
            mod_name = dotted.rsplit(".", 1)[0]
        if not mod_name:
            mod_name = "builtins"
        mod_obj = sys.modules.get(mod_name) or _import_and_traverse(mod_name) or builtins
        if hasattr(target_obj, "__name__"):
            symbol_key = target_obj.__name__

    if mod_obj is not None:
        stub_path, line_map = _generate_module_stub(mod_name or "builtins", mod_obj)
        line_num = line_map.get(symbol_key) or line_map.get(dotted.split(".")[-1]) or 1
        return _make_location(stub_path, line_num, 0, "definition", project_root)

    return None


def _resolve_goto(
    code: str,
    line: int,
    col: int,
    file_path: str | None,
    project_root: str | None,
    goto_kind: str,
    symbols: dict[str, Any],
) -> list[dict[str, Any]]:
    dotted, leaf = _extract_symbol_at(code, line, col)
    if not dotted and not leaf:
        return []

    cur_file = os.path.abspath(file_path) if file_path else "<buffer>"
    lines = code.splitlines()

    if goto_kind == "references":
        target_name = leaf or dotted.split(".")[-1]
        all_refs = _find_references_in_text(code, target_name, cur_file, project_root)
        for fpath in _iter_project_python_files(project_root, file_path):
            if fpath == cur_file:
                continue
            try:
                with open(fpath, "r", encoding="utf-8", errors="replace") as fh:
                    ftext = fh.read()
                if target_name in ftext:
                    all_refs.extend(_find_references_in_text(ftext, target_name, fpath, project_root))
            except Exception:
                continue
            if len(all_refs) >= 250:
                break
        return all_refs[:250]

    if goto_kind == "implementation":
        target_name = leaf or dotted.split(".")[-1]
        impls: list[dict[str, Any]] = []
        for fpath in _iter_project_python_files(project_root, file_path):
            try:
                src = code if fpath == cur_file else open(fpath, "r", encoding="utf-8", errors="replace").read()
                ftree = ast.parse(src)
                flines = src.splitlines()
                for node in ast.walk(ftree):
                    if isinstance(node, ast.ClassDef):
                        base_names = [_safe_unparse(b) or "" for b in node.bases]
                        if any(b.split(".")[-1] == target_name for b in base_names):
                            impls.append(_make_location(
                                fpath, node.lineno, node.col_offset, "subclass", project_root,
                                flines[node.lineno - 1].strip() if node.lineno <= len(flines) else ""
                            ))
                        for item in node.body:
                            if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)) and item.name == target_name:
                                impls.append(_make_location(
                                    fpath, item.lineno, item.col_offset, "method", project_root,
                                    flines[item.lineno - 1].strip() if item.lineno <= len(flines) else ""
                                ))
            except Exception:
                continue
        if impls:
            return impls[:100]

    # Definition / Declaration (fallback for Implementation too)
    parts = [p for p in dotted.split(".") if p]
    target = leaf or (parts[-1] if parts else "")

    # 1. `self.attr` / `self.method`
    if len(parts) >= 2 and parts[0] == "self":
        member = parts[1]
        for cname, cinfo in symbols["classes"].items():
            if member in cinfo["methods"]:
                m = cinfo["methods"][member]
                return [_make_location(
                    cur_file, m["line"], m["col"], "method", project_root,
                    lines[m["line"] - 1].strip() if m["line"] <= len(lines) else ""
                )]
            if member in cinfo.get("attr_locs", {}):
                ln, cl = cinfo["attr_locs"][member]
                return [_make_location(
                    cur_file, ln, cl, "attribute", project_root,
                    lines[ln - 1].strip() if ln <= len(lines) else ""
                )]

    # 2. Local AST functions / classes / variables (and imports for "declaration")
    if target in symbols["functions"]:
        f = symbols["functions"][target]
        return [_make_location(
            cur_file, f["line"], f["col"], "function", project_root,
            lines[f["line"] - 1].strip() if f["line"] <= len(lines) else ""
        )]
    if target in symbols["classes"]:
        c = symbols["classes"][target]
        return [_make_location(
            cur_file, c["line"], c["col"], "class", project_root,
            lines[c["line"] - 1].strip() if c["line"] <= len(lines) else ""
        )]
    # 3. Runtime object source resolution (imported modules, stdlib, packages, builtins)
    obj, local_cls = _resolve_dotted_object(dotted, symbols)
    if local_cls and "." in local_cls:
        cname, mname = local_cls.split(".", 1)
        if cname in symbols["classes"]:
            cinfo = symbols["classes"][cname]
            if mname in cinfo["methods"]:
                m = cinfo["methods"][mname]
                return [_make_location(
                    cur_file, m["line"], m["col"], "method", project_root,
                    lines[m["line"] - 1].strip() if m["line"] <= len(lines) else ""
                )]
            if mname in cinfo.get("attr_locs", {}):
                ln, cl = cinfo["attr_locs"][mname]
                return [_make_location(
                    cur_file, ln, cl, "attribute", project_root,
                    lines[ln - 1].strip() if ln <= len(lines) else ""
                )]
    elif local_cls and local_cls in symbols["classes"]:
        c = symbols["classes"][local_cls]
        return [_make_location(
            cur_file, c["line"], c["col"], "class", project_root,
            lines[c["line"] - 1].strip() if c["line"] <= len(lines) else ""
        )]

    if obj is not None:
        ext_loc = _resolve_external_object_location(obj, dotted, project_root)
        if ext_loc is not None:
            return [ext_loc]

    # 3b. Import line fallback if target was an unresolvable import
    if goto_kind == "declaration" and target in symbols.get("import_locs", {}):
        ln, cl = symbols["import_locs"][target]
        return [_make_location(
            cur_file, ln, cl, "import", project_root,
            lines[ln - 1].strip() if ln <= len(lines) else ""
        )]

    # 4. Local variable assignment fallback
    if target in symbols.get("var_locs", {}):
        ln, cl = symbols["var_locs"][target]
        return [_make_location(
            cur_file, ln, cl, "variable", project_root,
            lines[ln - 1].strip() if ln <= len(lines) else ""
        )]

    # 5. Cross-project AST definition scan for symbol name
    for fpath in _iter_project_python_files(project_root, file_path):
        if fpath == cur_file:
            continue
        try:
            src = open(fpath, "r", encoding="utf-8", errors="replace").read()
            if target not in src:
                continue
            ftree = ast.parse(src)
            flines = src.splitlines()
            for node in ftree.body:
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.name == target:
                    return [_make_location(
                        fpath, node.lineno, node.col_offset, "definition", project_root,
                        flines[node.lineno - 1].strip() if node.lineno <= len(flines) else ""
                    )]
        except Exception:
            continue

    return []


def analyze_request(req: dict[str, Any]) -> dict[str, Any]:
    code: str = req.get("code", "")
    line: int = max(1, int(req.get("line", 1)))
    col: int = max(0, int(req.get("col", 0)))
    file_path: str | None = req.get("file_path")
    project_root: str | None = req.get("project_root")
    mode: str = req.get("mode", "complete")
    goto_kind: str = req.get("goto_kind", "definition")

    _setup_sys_path(file_path, project_root)

    if mode == "diagnostics":
        return {"diagnostics": _check_diagnostics(code, file_path)}

    tree = _parse_ast_tolerant(code, line)
    symbols = _collect_ast_symbols(tree, code)

    if mode == "goto":
        return {
            "locations": _resolve_goto(code, line, col, file_path, project_root, goto_kind, symbols)
        }

    lines = code.splitlines()
    cur_line = lines[line - 1] if 1 <= line <= len(lines) else ""
    before = cur_line[:col]

    if mode == "hover":
        # Expand dotted symbol around (line, col)
        after = cur_line[col:]
        left_m = re.search(r"([A-Za-z_][\w.]*)$", before)
        right_m = re.match(r"^([A-Za-z_]\w*)", after)
        symbol_expr = ""
        if left_m:
            symbol_expr = left_m.group(1) + (right_m.group(1) if right_m else "")
        elif right_m:
            symbol_expr = right_m.group(1)

        hover_doc = _resolve_symbol_doc(symbol_expr, symbols)
        call_ctx = _extract_call_context(before)
        signature_help = None
        if call_ctx:
            callee, active_param = call_ctx
            callee_doc = _resolve_symbol_doc(callee, symbols)
            if callee_doc:
                callee_doc["active_param"] = active_param
                signature_help = callee_doc
        return {
            "hover": hover_doc,
            "signature_help": signature_help,
        }

    # Default: completion mode
    dot_m = re.search(r"([A-Za-z_][\w.]*)\.(\w*)$", before)
    call_ctx = _extract_call_context(before)
    signature_help = None
    if call_ctx:
        callee, active_param = call_ctx
        callee_doc = _resolve_symbol_doc(callee, symbols)
        if callee_doc:
            callee_doc["active_param"] = active_param
            signature_help = callee_doc

    if dot_m:
        chain = dot_m.group(1)
        prefix = dot_m.group(2)
        completions = _complete_members(chain, prefix, symbols)
        return {
            "completions": completions,
            "from_offset": len(prefix),
            "signature_help": signature_help,
        }

    id_m = re.search(r"([A-Za-z_]\w*)$", before)
    prefix = id_m.group(1) if id_m else ""
    completions = _complete_identifiers(prefix, symbols)
    return {
        "completions": completions,
        "from_offset": len(prefix),
        "signature_help": signature_help,
    }


def main() -> None:
    try:
        raw = sys.stdin.read()
        req = json.loads(raw) if raw.strip() else {}
        res = analyze_request(req)
    except Exception as exc:
        res = {"completions": [], "error": str(exc)}
    sys.stdout.write(json.dumps(res))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
