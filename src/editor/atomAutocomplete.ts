import { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  Completion,
  CompletionContext,
  CompletionResult,
  autocompletion,
  completionKeymap,
} from "@codemirror/autocomplete";

type AtomIconKind =
  | "module"
  | "variable"
  | "class"
  | "type"
  | "function"
  | "method"
  | "property"
  | "constant"
  | "keyword"
  | "snippet"
  | "text";

function resolveIconKind(typeStr?: string): AtomIconKind {
  if (!typeStr) return "text";
  const tokens = typeStr.toLowerCase().split(/\s+/);
  for (const tok of tokens) {
    if (tok === "module" || tok === "namespace" || tok === "package" || tok === "import") {
      return "module";
    }
    if (tok === "variable" || tok === "local") return "variable";
    if (tok === "class") return "class";
    if (tok === "type" || tok === "interface" || tok === "enum") return "type";
    if (tok === "method") return "method";
    if (tok === "function") return "function";
    if (tok === "property" || tok === "attribute") return "property";
    if (tok === "constant" || tok === "value") return "constant";
    if (tok === "keyword") return "keyword";
    if (tok === "snippet") return "snippet";
    if (tok === "text") return "text";
  }
  return "text";
}

function createCubeSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  // 3D isometric package/module cube matching Atom autocomplete-plus
  const outline = document.createElementNS(ns, "path");
  outline.setAttribute(
    "d",
    "M8 1.6L13.6 4.7V11.3L8 14.4L2.4 11.3V4.7L8 1.6Z"
  );
  outline.setAttribute("stroke", "currentColor");
  outline.setAttribute("stroke-width", "1.35");
  outline.setAttribute("stroke-linejoin", "round");

  const inner = document.createElementNS(ns, "path");
  inner.setAttribute("d", "M2.6 4.8L8 7.8L13.4 4.8M8 7.8V14.2");
  inner.setAttribute("stroke", "currentColor");
  inner.setAttribute("stroke-width", "1.2");
  inner.setAttribute("stroke-linejoin", "round");

  svg.appendChild(outline);
  svg.appendChild(inner);
  return svg;
}

function createSnippetSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(ns, "path");
  path.setAttribute(
    "d",
    "M4.5 4.2L8.5 8L4.5 11.8M9 11.8H12.5"
  );
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.6");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  return svg;
}

const LETTER_BY_KIND: Record<Exclude<AtomIconKind, "module" | "snippet">, string> = {
  variable: "v",
  class: "c",
  type: "t",
  function: "f",
  method: "m",
  property: "p",
  constant: "C",
  keyword: "k",
  text: "T",
};

function renderAtomCompletionIcon(completion: Completion): HTMLElement {
  const kind = resolveIconKind(completion.type);
  const badge = document.createElement("span");
  badge.className = `cm-atom-completion-icon cm-atom-icon-${kind}`;
  badge.setAttribute("aria-hidden", "true");

  if (kind === "module") {
    badge.appendChild(createCubeSvg());
  } else if (kind === "snippet") {
    badge.appendChild(createSnippetSvg());
  } else {
    const glyph = document.createElement("span");
    glyph.className = "cm-atom-icon-letter";
    glyph.textContent = LETTER_BY_KIND[kind];
    badge.appendChild(glyph);
  }
  return badge;
}

const PYTHON_MODULE_MEMBERS: Record<string, Completion[]> = {
  numpy: [
    { label: "abs", type: "module", detail: "ufunc" },
    { label: "absolute_import", type: "variable", detail: "feature" },
    { label: "Arrayterator", type: "module", detail: "class" },
    { label: "bool", type: "class", detail: "type" },
    { label: "char", type: "module", detail: "submodule" },
    { label: "chararray", type: "module", detail: "class" },
    { label: "compat", type: "module", detail: "submodule" },
    { label: "complex", type: "class", detail: "type" },
    { label: "conftest", type: "module", detail: "submodule" },
    { label: "copyreg", type: "module", detail: "submodule" },
    { label: "arange", type: "function", detail: "(start, stop, step)" },
    { label: "array", type: "function", detail: "(object, dtype=None)" },
    { label: "asarray", type: "function", detail: "(a, dtype=None)" },
    { label: "concatenate", type: "function", detail: "(arrays, axis=0)" },
    { label: "dot", type: "function", detail: "(a, b)" },
    { label: "dtype", type: "class", detail: "type" },
    { label: "empty", type: "function", detail: "(shape, dtype=float)" },
    { label: "eye", type: "function", detail: "(N, M=None)" },
    { label: "float32", type: "class", detail: "scalar" },
    { label: "float64", type: "class", detail: "scalar" },
    { label: "int32", type: "class", detail: "scalar" },
    { label: "int64", type: "class", detail: "scalar" },
    { label: "linalg", type: "module", detail: "submodule" },
    { label: "linspace", type: "function", detail: "(start, stop, num=50)" },
    { label: "matmul", type: "function", detail: "(x1, x2)" },
    { label: "max", type: "function", detail: "(a, axis=None)" },
    { label: "mean", type: "function", detail: "(a, axis=None)" },
    { label: "min", type: "function", detail: "(a, axis=None)" },
    { label: "nan", type: "constant", detail: "float" },
    { label: "ndarray", type: "class", detail: "class" },
    { label: "ones", type: "function", detail: "(shape, dtype=None)" },
    { label: "pi", type: "constant", detail: "float" },
    { label: "random", type: "module", detail: "submodule" },
    { label: "reshape", type: "function", detail: "(a, newshape)" },
    { label: "shape", type: "function", detail: "(a)" },
    { label: "sqrt", type: "function", detail: "(x)" },
    { label: "std", type: "function", detail: "(a, axis=None)" },
    { label: "sum", type: "function", detail: "(a, axis=None)" },
    { label: "transpose", type: "function", detail: "(a, axes=None)" },
    { label: "where", type: "function", detail: "(condition, x, y)" },
    { label: "zeros", type: "function", detail: "(shape, dtype=float)" },
  ],
  "numpy.random": [
    { label: "choice", type: "function", detail: "(a, size=None)" },
    { label: "default_rng", type: "function", detail: "(seed=None)" },
    { label: "normal", type: "function", detail: "(loc=0.0, scale=1.0)" },
    { label: "rand", type: "function", detail: "(*d)" },
    { label: "randint", type: "function", detail: "(low, high=None)" },
    { label: "randn", type: "function", detail: "(*d)" },
    { label: "seed", type: "function", detail: "(seed=None)" },
    { label: "shuffle", type: "function", detail: "(x)" },
    { label: "uniform", type: "function", detail: "(low=0.0, high=1.0)" },
  ],
  "numpy.linalg": [
    { label: "det", type: "function", detail: "(a)" },
    { label: "eig", type: "function", detail: "(a)" },
    { label: "inv", type: "function", detail: "(a)" },
    { label: "norm", type: "function", detail: "(x, ord=None)" },
    { label: "solve", type: "function", detail: "(a, b)" },
    { label: "svd", type: "function", detail: "(a)" },
  ],
  os: [
    { label: "chdir", type: "function", detail: "(path)" },
    { label: "environ", type: "variable", detail: "Mapping" },
    { label: "getcwd", type: "function", detail: "() -> str" },
    { label: "getenv", type: "function", detail: "(key, default=None)" },
    { label: "listdir", type: "function", detail: "(path='.')" },
    { label: "makedirs", type: "function", detail: "(name, exist_ok=False)" },
    { label: "mkdir", type: "function", detail: "(path)" },
    { label: "name", type: "variable", detail: "str" },
    { label: "path", type: "module", detail: "posixpath" },
    { label: "remove", type: "function", detail: "(path)" },
    { label: "rename", type: "function", detail: "(src, dst)" },
    { label: "sep", type: "constant", detail: "str" },
    { label: "walk", type: "function", detail: "(top)" },
  ],
  "os.path": [
    { label: "abspath", type: "function", detail: "(path)" },
    { label: "basename", type: "function", detail: "(p)" },
    { label: "dirname", type: "function", detail: "(p)" },
    { label: "exists", type: "function", detail: "(path)" },
    { label: "isdir", type: "function", detail: "(s)" },
    { label: "isfile", type: "function", detail: "(path)" },
    { label: "join", type: "function", detail: "(a, *p)" },
    { label: "normpath", type: "function", detail: "(path)" },
    { label: "splitext", type: "function", detail: "(p)" },
  ],
  sys: [
    { label: "argv", type: "variable", detail: "list[str]" },
    { label: "executable", type: "variable", detail: "str" },
    { label: "exit", type: "function", detail: "(status=0)" },
    { label: "modules", type: "variable", detail: "dict" },
    { label: "path", type: "variable", detail: "list[str]" },
    { label: "platform", type: "constant", detail: "str" },
    { label: "stderr", type: "variable", detail: "TextIO" },
    { label: "stdin", type: "variable", detail: "TextIO" },
    { label: "stdout", type: "variable", detail: "TextIO" },
    { label: "version", type: "constant", detail: "str" },
    { label: "version_info", type: "constant", detail: "tuple" },
  ],
  math: [
    { label: "acos", type: "function", detail: "(x)" },
    { label: "asin", type: "function", detail: "(x)" },
    { label: "atan", type: "function", detail: "(x)" },
    { label: "atan2", type: "function", detail: "(y, x)" },
    { label: "ceil", type: "function", detail: "(x)" },
    { label: "cos", type: "function", detail: "(x)" },
    { label: "degrees", type: "function", detail: "(x)" },
    { label: "e", type: "constant", detail: "float" },
    { label: "exp", type: "function", detail: "(x)" },
    { label: "fabs", type: "function", detail: "(x)" },
    { label: "factorial", type: "function", detail: "(n)" },
    { label: "floor", type: "function", detail: "(x)" },
    { label: "inf", type: "constant", detail: "float" },
    { label: "isnan", type: "function", detail: "(x)" },
    { label: "log", type: "function", detail: "(x, base=e)" },
    { label: "log10", type: "function", detail: "(x)" },
    { label: "nan", type: "constant", detail: "float" },
    { label: "pi", type: "constant", detail: "float" },
    { label: "pow", type: "function", detail: "(x, y)" },
    { label: "radians", type: "function", detail: "(x)" },
    { label: "sin", type: "function", detail: "(x)" },
    { label: "sqrt", type: "function", detail: "(x)" },
    { label: "tan", type: "function", detail: "(x)" },
    { label: "tau", type: "constant", detail: "float" },
  ],
  json: [
    { label: "dump", type: "function", detail: "(obj, fp)" },
    { label: "dumps", type: "function", detail: "(obj, *, indent=None)" },
    { label: "JSONDecodeError", type: "class", detail: "ValueError" },
    { label: "JSONDecoder", type: "class", detail: "class" },
    { label: "JSONEncoder", type: "class", detail: "class" },
    { label: "load", type: "function", detail: "(fp)" },
    { label: "loads", type: "function", detail: "(s)" },
  ],
  re: [
    { label: "compile", type: "function", detail: "(pattern, flags=0)" },
    { label: "findall", type: "function", detail: "(pattern, string)" },
    { label: "finditer", type: "function", detail: "(pattern, string)" },
    { label: "fullmatch", type: "function", detail: "(pattern, string)" },
    { label: "IGNORECASE", type: "constant", detail: "RegexFlag" },
    { label: "match", type: "function", detail: "(pattern, string)" },
    { label: "MULTILINE", type: "constant", detail: "RegexFlag" },
    { label: "search", type: "function", detail: "(pattern, string)" },
    { label: "split", type: "function", detail: "(pattern, string)" },
    { label: "sub", type: "function", detail: "(pattern, repl, string)" },
  ],
  pathlib: [
    { label: "Path", type: "class", detail: "PurePath" },
    { label: "PosixPath", type: "class", detail: "Path" },
    { label: "PurePath", type: "class", detail: "object" },
    { label: "WindowsPath", type: "class", detail: "Path" },
  ],
  datetime: [
    { label: "date", type: "class", detail: "class" },
    { label: "datetime", type: "class", detail: "date" },
    { label: "time", type: "class", detail: "class" },
    { label: "timedelta", type: "class", detail: "class" },
    { label: "timezone", type: "class", detail: "tzinfo" },
  ],
  time: [
    { label: "monotonic", type: "function", detail: "() -> float" },
    { label: "perf_counter", type: "function", detail: "() -> float" },
    { label: "sleep", type: "function", detail: "(secs)" },
    { label: "strftime", type: "function", detail: "(format)" },
    { label: "time", type: "function", detail: "() -> float" },
  ],
  random: [
    { label: "choice", type: "function", detail: "(seq)" },
    { label: "randint", type: "function", detail: "(a, b)" },
    { label: "random", type: "function", detail: "() -> float" },
    { label: "randrange", type: "function", detail: "(start, stop=None)" },
    { label: "sample", type: "function", detail: "(population, k)" },
    { label: "seed", type: "function", detail: "(a=None)" },
    { label: "shuffle", type: "function", detail: "(x)" },
    { label: "uniform", type: "function", detail: "(a, b)" },
  ],
  collections: [
    { label: "ChainMap", type: "class", detail: "MutableMapping" },
    { label: "Counter", type: "class", detail: "dict" },
    { label: "defaultdict", type: "class", detail: "dict" },
    { label: "deque", type: "class", detail: "class" },
    { label: "namedtuple", type: "function", detail: "(typename, field_names)" },
    { label: "OrderedDict", type: "class", detail: "dict" },
  ],
  typing: [
    { label: "Any", type: "type", detail: "special form" },
    { label: "Callable", type: "type", detail: "generic" },
    { label: "Dict", type: "type", detail: "generic" },
    { label: "Iterable", type: "type", detail: "generic" },
    { label: "List", type: "type", detail: "generic" },
    { label: "Literal", type: "type", detail: "special form" },
    { label: "Optional", type: "type", detail: "special form" },
    { label: "Protocol", type: "class", detail: "type" },
    { label: "Sequence", type: "type", detail: "generic" },
    { label: "Tuple", type: "type", detail: "generic" },
    { label: "TypeVar", type: "class", detail: "class" },
    { label: "Union", type: "type", detail: "special form" },
  ],
  pandas: [
    { label: "concat", type: "function", detail: "(objs, axis=0)" },
    { label: "DataFrame", type: "class", detail: "NDFrame" },
    { label: "date_range", type: "function", detail: "(start, end)" },
    { label: "merge", type: "function", detail: "(left, right)" },
    { label: "read_csv", type: "function", detail: "(filepath_or_buffer)" },
    { label: "read_json", type: "function", detail: "(path_or_buf)" },
    { label: "Series", type: "class", detail: "NDFrame" },
    { label: "to_datetime", type: "function", detail: "(arg)" },
  ],
};

const COMMON_OBJECT_MEMBERS: Completion[] = [
  { label: "append", type: "method", detail: "(object)" },
  { label: "clear", type: "method", detail: "()" },
  { label: "copy", type: "method", detail: "()" },
  { label: "count", type: "method", detail: "(value)" },
  { label: "extend", type: "method", detail: "(iterable)" },
  { label: "format", type: "method", detail: "(*args, **kwargs)" },
  { label: "get", type: "method", detail: "(key, default=None)" },
  { label: "items", type: "method", detail: "()" },
  { label: "join", type: "method", detail: "(iterable)" },
  { label: "keys", type: "method", detail: "()" },
  { label: "lower", type: "method", detail: "() -> str" },
  { label: "pop", type: "method", detail: "(index=-1)" },
  { label: "replace", type: "method", detail: "(old, new)" },
  { label: "split", type: "method", detail: "(sep=None)" },
  { label: "strip", type: "method", detail: "(chars=None)" },
  { label: "update", type: "method", detail: "(other)" },
  { label: "upper", type: "method", detail: "() -> str" },
  { label: "values", type: "method", detail: "()" },
];

function parseImportAliases(docText: string): Record<string, string> {
  const aliases: Record<string, string> = {};
  const lines = docText.split("\n", 180);
  for (const line of lines) {
    const trimmed = line.trim();
    // Match: import foo as bar, baz as qux
    const impMatch = /^import\s+(.+)$/.exec(trimmed);
    if (impMatch) {
      for (const part of impMatch[1].split(",")) {
        const seg = part.trim();
        const asMatch = /^([a-zA-Z_][\w.]*)\s+as\s+([a-zA-Z_]\w*)$/.exec(seg);
        if (asMatch) {
          aliases[asMatch[2]] = asMatch[1];
        } else if (/^[a-zA-Z_][\w.]*$/.test(seg)) {
          const top = seg.split(".")[0];
          aliases[top] = top;
        }
      }
      continue;
    }
    // Match: from pkg import name as alias
    const fromMatch = /^from\s+([a-zA-Z_][\w.]*)\s+import\s+(.+)$/.exec(trimmed);
    if (fromMatch) {
      const basePkg = fromMatch[1];
      for (const part of fromMatch[2].split(",")) {
        const seg = part.trim();
        const asMatch = /^([a-zA-Z_]\w*)\s+as\s+([a-zA-Z_]\w*)$/.exec(seg);
        if (asMatch) {
          aliases[asMatch[2]] = `${basePkg}.${asMatch[1]}`;
        } else if (/^[a-zA-Z_]\w*$/.test(seg)) {
          aliases[seg] = `${basePkg}.${seg}`;
        }
      }
    }
  }
  return aliases;
}

function collectSelfMembers(docText: string): Completion[] {
  const found = new Map<string, Completion>();
  const attrRe = /self\.([a-zA-Z_]\w*)\s*(?:=|:)/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(docText)) !== null) {
    if (!found.has(m[1])) {
      found.set(m[1], { label: m[1], type: "property", detail: "self attr" });
    }
  }
  const methodRe = /^\s+def\s+([a-zA-Z_]\w*)\s*\(\s*self/gm;
  while ((m = methodRe.exec(docText)) !== null) {
    if (!found.has(m[1])) {
      found.set(m[1], { label: m[1], type: "method", detail: "method" });
    }
  }
  return Array.from(found.values());
}

export function pythonMemberCompletion(
  context: CompletionContext
): CompletionResult | null {
  const match = context.matchBefore(/([a-zA-Z_][\w.]*)\.(\w*)$/);
  if (!match) return null;

  const dotIdx = match.text.lastIndexOf(".");
  if (dotIdx < 0) return null;

  const targetChain = match.text.slice(0, dotIdx);
  const from = match.from + dotIdx + 1;
  const docText = context.state.doc.toString();

  if (targetChain === "self") {
    const selfOptions = collectSelfMembers(docText);
    if (selfOptions.length === 0) return null;
    return {
      from,
      options: selfOptions,
      validFor: /^\w*$/,
    };
  }

  const aliases = parseImportAliases(docText);
  const parts = targetChain.split(".");
  const rootAlias = aliases[parts[0]] || parts[0];
  const resolvedTarget =
    parts.length > 1 ? `${rootAlias}.${parts.slice(1).join(".")}` : rootAlias;

  const moduleMembers = PYTHON_MODULE_MEMBERS[resolvedTarget];
  if (moduleMembers) {
    return {
      from,
      options: moduleMembers,
      validFor: /^\w*$/,
    };
  }

  // Fallback for known common aliases even if not yet imported
  if (targetChain === "np" && PYTHON_MODULE_MEMBERS.numpy) {
    return {
      from,
      options: PYTHON_MODULE_MEMBERS.numpy,
      validFor: /^\w*$/,
    };
  }
  if (targetChain === "pd" && PYTHON_MODULE_MEMBERS.pandas) {
    return {
      from,
      options: PYTHON_MODULE_MEMBERS.pandas,
      validFor: /^\w*$/,
    };
  }

  if (context.explicit || match.text.length > dotIdx + 1) {
    return {
      from,
      options: COMMON_OBJECT_MEMBERS,
      validFor: /^\w*$/,
    };
  }

  return null;
}

export function createAtomAutocompletion(): Extension {
  return autocompletion({
    icons: false,
    activateOnTyping: true,
    activateOnTypingDelay: 65,
    maxRenderedOptions: 80,
    tooltipClass: () => "cm-atom-autocomplete",
    optionClass: (completion) =>
      `cm-atom-option cm-atom-option-${resolveIconKind(completion.type)}`,
    addToOptions: [
      {
        render: (completion, _state, _view: EditorView) =>
          renderAtomCompletionIcon(completion),
        position: 20,
      },
    ],
  });
}

export { completionKeymap };
