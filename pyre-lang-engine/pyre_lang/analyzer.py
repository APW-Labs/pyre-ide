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
import json
import keyword
import os
import re
import sys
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
    functions: dict[str, dict[str, Any]] = {}
    classes: dict[str, dict[str, Any]] = {}
    variables: dict[str, str | None] = {}  # var_name -> inferred type/module expression

    if tree is not None:
        for node in tree.body:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    local_name = alias.asname or alias.name.split(".")[0]
                    imports[local_name] = alias.name.split(".")[0] if not alias.asname else alias.name
            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    for alias in node.names:
                        if alias.name == "*":
                            continue
                        local_name = alias.asname or alias.name
                        imports[local_name] = f"{node.module}.{alias.name}"
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                functions[node.name] = _extract_ast_function(node)
            elif isinstance(node, ast.ClassDef):
                methods: dict[str, dict[str, Any]] = {}
                attrs: dict[str, str | None] = {}
                for item in node.body:
                    if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        methods[item.name] = _extract_ast_function(item, skip_self=True)
                        for sub in ast.walk(item):
                            if isinstance(sub, ast.Assign):
                                for tgt in sub.targets:
                                    if (
                                        isinstance(tgt, ast.Attribute)
                                        and isinstance(tgt.value, ast.Name)
                                        and tgt.value.id == "self"
                                    ):
                                        attrs[tgt.attr] = _infer_expr_type(sub.value)
                    elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
                        attrs[item.target.id] = _safe_unparse(item.annotation)
                classes[node.name] = {
                    "doc": ast.get_docstring(node) or "",
                    "methods": methods,
                    "attrs": attrs,
                    "bases": [_safe_unparse(b) for b in node.bases],
                }
            elif isinstance(node, ast.Assign):
                inferred = _infer_expr_type(node.value)
                for tgt in node.targets:
                    if isinstance(tgt, ast.Name):
                        variables[tgt.id] = inferred
            elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                variables[node.target.id] = _safe_unparse(node.annotation) or _infer_expr_type(
                    node.value
                )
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
        "functions": functions,
        "classes": classes,
        "variables": variables,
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
            if inferred in BUILTIN_TYPES and not rest:
                return BUILTIN_TYPES[inferred], None
            if inferred in symbols["classes"] and not rest:
                return None, inferred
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


def _check_diagnostics(code: str, file_path: str | None) -> list[dict[str, Any]]:
    try:
        compile(code, file_path or "<buffer>", "exec")
        return []
    except SyntaxError as exc:
        return [
            {
                "line": exc.lineno or 1,
                "col": max(0, (exc.offset or 1) - 1),
                "end_line": exc.end_lineno or exc.lineno or 1,
                "end_col": max(0, (exc.end_offset or (exc.offset or 1) + 1) - 1),
                "message": exc.msg or "SyntaxError",
                "severity": "error",
            }
        ]
    except Exception:
        return []


def analyze_request(req: dict[str, Any]) -> dict[str, Any]:
    code: str = req.get("code", "")
    line: int = max(1, int(req.get("line", 1)))
    col: int = max(0, int(req.get("col", 0)))
    file_path: str | None = req.get("file_path")
    project_root: str | None = req.get("project_root")
    mode: str = req.get("mode", "complete")

    _setup_sys_path(file_path, project_root)

    if mode == "diagnostics":
        return {"diagnostics": _check_diagnostics(code, file_path)}

    tree = _parse_ast_tolerant(code, line)
    symbols = _collect_ast_symbols(tree, code)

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
