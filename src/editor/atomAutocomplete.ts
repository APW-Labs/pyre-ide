import { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  Completion,
  CompletionContext,
  CompletionResult,
  autocompletion,
  completionKeymap,
} from "@codemirror/autocomplete";
import { PythonCompletionItem } from "../types/atom";
import {
  PythonIntelContext,
  buildPythonDocCard,
  queryPythonRuntime,
} from "./pythonIntel";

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

  const outline = document.createElementNS(ns, "path");
  outline.setAttribute("d", "M8 1.6L13.6 4.7V11.3L8 14.4L2.4 11.3V4.7L8 1.6Z");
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
  path.setAttribute("d", "M4.5 4.2L8.5 8L4.5 11.8M9 11.8H12.5");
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

function toCodeMirrorCompletion(item: PythonCompletionItem): Completion {
  const hasDocs = Boolean(item.doc || item.summary || item.params.length > 0 || item.signature);
  return {
    label: item.label,
    type: item.kind,
    detail: item.detail || item.kind,
    boost: item.kind === "function" || item.kind === "method" || item.kind === "class" ? 2 : 0,
    info: hasDocs
      ? () =>
          buildPythonDocCard({
            name: item.label,
            kind: item.kind,
            signature: item.signature,
            return_type: item.return_type,
            params: item.params,
            summary: item.summary,
            doc: item.doc,
          })
      : undefined,
  };
}

const STATIC_PYTHON_FALLBACK: Record<string, Completion[]> = {
  os: [
    { label: "getcwd", type: "function", detail: "() -> str", info: "Return a unicode string representing the current working directory." },
    { label: "listdir", type: "function", detail: "(path='.')", info: "Return a list containing the names of the files in the directory." },
    { label: "path", type: "module", detail: "posixpath", info: "Common pathname manipulations module." },
    { label: "environ", type: "variable", detail: "Mapping", info: "A mapping object representing the string environment." },
  ],
  json: [
    { label: "dumps", type: "function", detail: "(obj, *, indent=None)", info: "Serialize obj to a JSON formatted str." },
    { label: "loads", type: "function", detail: "(s)", info: "Deserialize s (a str, bytes or bytearray instance containing a JSON document) to a Python object." },
    { label: "dump", type: "function", detail: "(obj, fp)", info: "Serialize obj as a JSON formatted stream to fp." },
    { label: "load", type: "function", detail: "(fp)", info: "Deserialize fp (a .read()-supporting file-like object containing a JSON document) to a Python object." },
  ],
};

export function createPythonRuntimeCompletionSource(
  getCtx: () => PythonIntelContext
) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const ctx = getCtx();
    const dotMatch = context.matchBefore(/([a-zA-Z_][\w.]*)\.(\w*)$/);
    const idMatch = context.matchBefore(/[a-zA-Z_]\w*$/);

    if (!dotMatch && !idMatch && !context.explicit) {
      return null;
    }

    if (ctx.enableRuntimeAutocomplete) {
      const lineInfo = context.state.doc.lineAt(context.pos);
      const col = context.pos - lineInfo.from;
      const res = await queryPythonRuntime(
        ctx,
        context.state.doc.toString(),
        lineInfo.number,
        col,
        "complete"
      );

      if (res && res.completions.length > 0) {
        const from = Math.max(lineInfo.from, context.pos - (res.from_offset || 0));
        return {
          from,
          options: res.completions.map(toCodeMirrorCompletion),
          validFor: /^\w*$/,
        };
      }
    }

    // Fallback when runtime analyzer is disabled or running outside Tauri
    if (dotMatch) {
      const dotIdx = dotMatch.text.lastIndexOf(".");
      const chain = dotMatch.text.slice(0, dotIdx);
      const fallback = STATIC_PYTHON_FALLBACK[chain];
      if (fallback) {
        return {
          from: dotMatch.from + dotIdx + 1,
          options: fallback,
          validFor: /^\w*$/,
        };
      }
    }

    return null;
  };
}

export function createAtomAutocompletion(): Extension {
  return autocompletion({
    icons: false,
    activateOnTyping: true,
    activateOnTypingDelay: 85,
    maxRenderedOptions: 100,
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
