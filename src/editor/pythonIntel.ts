import { invoke } from "@tauri-apps/api/core";
import { Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  Tooltip,
  ViewPlugin,
  ViewUpdate,
  hoverTooltip,
} from "@codemirror/view";
import {
  PythonAnalysisResult,
  PythonDiagnosticItem,
  PythonParamInfo,
  PythonSymbolDoc,
} from "../types/atom";

export interface PythonIntelContext {
  pythonPath: string;
  filePath: string | null;
  projectRoot: string;
  enableRuntimeAutocomplete: boolean;
  enableHoverDocs: boolean;
  enableSyntaxDiagnostics: boolean;
}

export async function queryPythonRuntime(
  ctx: PythonIntelContext,
  code: string,
  line: number,
  col: number,
  mode: "complete" | "hover" | "diagnostics" | "goto",
  gotoKind?: "definition" | "declaration" | "implementation" | "references"
): Promise<PythonAnalysisResult | null> {
  try {
    return await invoke<PythonAnalysisResult>("analyze_python_runtime", {
      pythonPath: ctx.pythonPath,
      code,
      line,
      col,
      filePath: ctx.filePath,
      projectRoot: ctx.projectRoot || null,
      mode,
      gotoKind: gotoKind ?? null,
    });
  } catch {
    return null;
  }
}

export function buildPythonDocCard(info: {
  name: string;
  kind: string;
  signature?: string | null;
  return_type?: string | null;
  params?: PythonParamInfo[];
  summary?: string;
  doc?: string;
  active_param?: number | null;
}): HTMLElement {
  const root = document.createElement("div");
  root.className = "cm-atom-doc-card";

  // Header: kind badge + signature
  const header = document.createElement("div");
  header.className = "cm-atom-doc-header";

  const kindPill = document.createElement("span");
  kindPill.className = `cm-atom-doc-kind cm-atom-icon-${info.kind || "text"}`;
  kindPill.textContent = info.kind || "symbol";
  header.appendChild(kindPill);

  const sig = document.createElement("code");
  sig.className = "cm-atom-doc-sig";
  const sigText = info.signature
    ? `${info.name}${info.signature}`
    : info.name;
  sig.textContent =
    info.return_type && !sigText.includes("->")
      ? `${sigText} -> ${info.return_type}`
      : sigText;
  header.appendChild(sig);
  root.appendChild(header);

  // Parameters ("What to pass")
  if (info.params && info.params.length > 0) {
    const paramSection = document.createElement("div");
    paramSection.className = "cm-atom-doc-params";

    const paramTitle = document.createElement("div");
    paramTitle.className = "cm-atom-doc-section-label";
    paramTitle.textContent = "Parameters";
    paramSection.appendChild(paramTitle);

    const paramList = document.createElement("div");
    paramList.className = "cm-atom-doc-param-list";

    info.params.forEach((p, idx) => {
      const chip = document.createElement("span");
      chip.className = "cm-atom-doc-param";
      if (info.active_param !== null && info.active_param !== undefined && idx === info.active_param) {
        chip.classList.add("active");
      }
      let txt = p.name;
      if (p.annotation) txt += `: ${p.annotation}`;
      if (p.default) txt += ` = ${p.default}`;
      chip.textContent = txt;
      paramList.appendChild(chip);
    });

    paramSection.appendChild(paramList);
    root.appendChild(paramSection);
  }

  // Documentation ("What it does")
  const docBodyText = (info.doc || info.summary || "").trim();
  if (docBodyText) {
    const docBody = document.createElement("pre");
    docBody.className = "cm-atom-doc-body";
    docBody.textContent = docBodyText;
    root.appendChild(docBody);
  }

  return root;
}

export function createPythonHoverTooltip(
  getCtx: () => PythonIntelContext
): Extension {
  return hoverTooltip(
    async (view, pos): Promise<Tooltip | null> => {
      const ctx = getCtx();
      if (!ctx.enableHoverDocs) return null;

      const lineInfo = view.state.doc.lineAt(pos);
      const col = pos - lineInfo.from;
      const lineText = lineInfo.text;

      // Only trigger hover over identifier characters
      const ch = lineText[col] || lineText[col - 1] || "";
      if (!/[A-Za-z0-9_]/.test(ch)) return null;

      const res = await queryPythonRuntime(
        ctx,
        view.state.doc.toString(),
        lineInfo.number,
        col,
        "hover"
      );

      const docData: PythonSymbolDoc | null | undefined =
        res?.hover || res?.signature_help;
      if (!docData) return null;
      if (!docData.doc && !docData.summary && !docData.signature && (!docData.params || docData.params.length === 0)) {
        return null;
      }

      // Compute word span for crisp tooltip anchoring
      let start = pos;
      let end = pos;
      while (start > lineInfo.from && /\w/.test(lineText[start - lineInfo.from - 1])) {
        start--;
      }
      while (end < lineInfo.to && /\w/.test(lineText[end - lineInfo.from])) {
        end++;
      }

      return {
        pos: start,
        end,
        above: true,
        create: () => {
          const dom = document.createElement("div");
          dom.className = "cm-atom-hover-doc";
          dom.appendChild(buildPythonDocCard(docData));
          return { dom };
        },
      };
    },
    { hoverTime: 320 }
  );
}

const setDiagnosticsEffect = StateEffect.define<PythonDiagnosticItem[]>();

const diagnosticsField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setDiagnosticsEffect)) {
        const builder = new RangeSetBuilder<Decoration>();
        const doc = tr.state.doc;
        for (const diag of eff.value) {
          if (diag.line < 1 || diag.line > doc.lines) continue;
          const lineObj = doc.line(diag.line);
          const from = Math.min(lineObj.to, lineObj.from + Math.max(0, diag.col));
          const to = Math.max(
            Math.min(lineObj.to, from + 1),
            Math.min(lineObj.to, lineObj.from + Math.max(diag.col + 1, diag.end_col))
          );
          if (from < lineObj.to) {
            builder.add(
              from,
              to,
              Decoration.mark({
                class: "cm-atom-diag-error",
                attributes: { title: `Python SyntaxError: ${diag.message}` },
              })
            );
          } else {
            builder.add(
              lineObj.from,
              lineObj.from,
              Decoration.line({
                class: "cm-atom-diag-error-line",
                attributes: { title: `Python SyntaxError: ${diag.message}` },
              })
            );
          }
        }
        return builder.finish();
      }
    }
    return decos.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function createPythonDiagnosticsExtension(
  getCtx: () => PythonIntelContext
): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: number | null = null;
      destroyed = false;

      constructor(readonly view: EditorView) {
        this.schedule();
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.schedule();
        }
      }

      schedule() {
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.runCheck(), 520);
      }

      async runCheck() {
        if (this.destroyed) return;
        const ctx = getCtx();
        if (!ctx.enableSyntaxDiagnostics) {
          this.view.dispatch({ effects: setDiagnosticsEffect.of([]) });
          return;
        }
        const res = await queryPythonRuntime(
          ctx,
          this.view.state.doc.toString(),
          1,
          0,
          "diagnostics"
        );
        if (this.destroyed || !res) return;
        this.view.dispatch({
          effects: setDiagnosticsEffect.of(res.diagnostics || []),
        });
      }

      destroy() {
        this.destroyed = true;
        if (this.timer !== null) window.clearTimeout(this.timer);
      }
    }
  );

  return [diagnosticsField, plugin];
}
