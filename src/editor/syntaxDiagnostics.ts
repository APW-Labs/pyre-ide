import { Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  hoverTooltip,
} from "@codemirror/view";
import { PythonDiagnosticItem } from "../types/atom";
import { PythonIntelContext, queryPythonRuntime } from "./pythonIntel";

const setDiagnosticsEffect = StateEffect.define<PythonDiagnosticItem[]>();

interface DiagnosticState {
  decos: DecorationSet;
  items: PythonDiagnosticItem[];
}

function resolveDocRange(
  doc: EditorView["state"]["doc"],
  diag: PythonDiagnosticItem
): { from: number; to: number } | null {
  if (diag.line < 1 || diag.line > doc.lines) return null;
  const lineObj = doc.line(diag.line);
  const from = Math.min(lineObj.to, lineObj.from + Math.max(0, diag.col));
  const to = Math.max(
    Math.min(lineObj.to, from + 1),
    Math.min(lineObj.to, lineObj.from + Math.max(diag.col + 1, diag.end_col))
  );
  return { from, to };
}

const diagnosticsField = StateField.define<DiagnosticState>({
  create() {
    return { decos: Decoration.none, items: [] };
  },
  update(state, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setDiagnosticsEffect)) {
        const doc = tr.state.doc;
        const resolved = eff.value
          .map((diag) => {
            const range = resolveDocRange(doc, diag);
            if (!range) return null;
            return { diag, ...range };
          })
          .filter((x): x is { diag: PythonDiagnosticItem; from: number; to: number } => x !== null)
          .sort((a, b) => a.from - b.from || a.to - b.to);

        const builder = new RangeSetBuilder<Decoration>();
        let lastPos = -1;
        for (const item of resolved) {
          const isWarn = item.diag.severity === "warning";
          const prefix = isWarn ? "Warning" : "Error";
          const markClass = isWarn ? "cm-atom-diag-warning" : "cm-atom-diag-error";
          const lineClass = isWarn ? "cm-atom-diag-warning-line" : "cm-atom-diag-error-line";

          if (item.from < item.to && item.from >= lastPos) {
            builder.add(
              item.from,
              item.to,
              Decoration.mark({
                class: markClass,
                attributes: { title: `${prefix}: ${item.diag.message}` },
              })
            );
            lastPos = item.to;
          } else {
            const lineObj = doc.lineAt(item.from);
            if (lineObj.from >= lastPos) {
              builder.add(
                lineObj.from,
                lineObj.from,
                Decoration.line({
                  class: lineClass,
                  attributes: { title: `${prefix}: ${item.diag.message}` },
                })
              );
              lastPos = lineObj.from;
            }
          }
        }
        return { decos: builder.finish(), items: eff.value };
      }
    }
    return { decos: state.decos.map(tr.changes), items: state.items };
  },
  provide: (f) => EditorView.decorations.from(f, (s) => s.decos),
});

const diagnosticsHoverTooltip = hoverTooltip(
  (view, pos) => {
    const items = view.state.field(diagnosticsField, false)?.items || [];
    if (items.length === 0) return null;

    const lineInfo = view.state.doc.lineAt(pos);
    const col = pos - lineInfo.from;
    const matches = items.filter((d) => {
      if (d.line !== lineInfo.number) return false;
      const startCol = Math.max(0, d.col);
      const endCol = Math.max(startCol + 1, d.end_col);
      return col >= startCol && col <= endCol;
    });

    if (matches.length === 0) return null;

    return {
      pos: lineInfo.from + Math.max(0, matches[0].col),
      end: Math.min(
        lineInfo.to,
        lineInfo.from + Math.max(matches[0].col + 1, matches[0].end_col)
      ),
      above: true,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-atom-diag-tooltip";
        for (const m of matches) {
          const row = document.createElement("div");
          row.className = `cm-atom-diag-tooltip-row ${m.severity === "warning" ? "warning" : "error"}`;
          const badge = document.createElement("span");
          badge.className = "cm-atom-diag-badge";
          badge.textContent = m.severity === "warning" ? "Warning" : "Syntax Error";
          const msg = document.createElement("span");
          msg.textContent = m.message;
          row.appendChild(badge);
          row.appendChild(msg);
          dom.appendChild(row);
        }
        return { dom };
      },
    };
  },
  { hoverTime: 220 }
);

function offsetToLineCol(code: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(offset, code.length));
  const chunk = code.slice(0, clamped);
  const lines = chunk.split("\n");
  return {
    line: lines.length,
    col: lines[lines.length - 1].length,
  };
}

function checkJsonDiagnostics(code: string): PythonDiagnosticItem[] {
  if (!code.trim()) return [];
  const diags: PythonDiagnosticItem[] = [];
  try {
    JSON.parse(code);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    let line = 1;
    let col = 0;

    const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg);
    const posMatch = /position\s+(\d+)/i.exec(msg);
    if (lineColMatch) {
      line = Math.max(1, parseInt(lineColMatch[1], 10));
      col = Math.max(0, parseInt(lineColMatch[2], 10) - 1);
    } else if (posMatch) {
      const lc = offsetToLineCol(code, parseInt(posMatch[1], 10));
      line = lc.line;
      col = lc.col;
    }

    diags.push({
      line,
      col,
      end_line: line,
      end_col: col + 2,
      message: msg,
      severity: "error",
    });
    return diags;
  }

  // Warn on duplicate JSON keys on same nesting level via quick line scan
  const lineKeyRegex = /^\s*"([^"]+)"\s*:/;
  const lines = code.split("\n");
  const keyStack: Set<string>[] = [new Set()];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (ln.includes("{")) {
      keyStack.push(new Set());
    }
    const km = lineKeyRegex.exec(ln);
    if (km && keyStack.length > 0) {
      const top = keyStack[keyStack.length - 1];
      const key = km[1];
      if (top.has(key)) {
        const colStart = Math.max(0, ln.indexOf(`"${key}"`));
        diags.push({
          line: i + 1,
          col: colStart,
          end_line: i + 1,
          end_col: colStart + key.length + 2,
          message: `Duplicate JSON key "${key}"`,
          severity: "warning",
        });
      } else {
        top.add(key);
      }
    }
    if (ln.includes("}") && keyStack.length > 1) {
      keyStack.pop();
    }
  }
  return diags;
}

function checkBracketAndLintDiagnostics(
  code: string,
  grammar: string
): PythonDiagnosticItem[] {
  const diags: PythonDiagnosticItem[] = [];
  const lines = code.split("\n");
  const isBraceLang = [
    "Java",
    "Kotlin",
    "JavaScript",
    "JavaScript React",
    "TypeScript",
    "TypeScript React",
    "Rust",
    "CSS",
  ].includes(grammar);

  if (!isBraceLang) return diags;

  const stack: Array<{ ch: string; line: number; col: number }> = [];
  const matchingOpen: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  const matchingClose: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

  let inBlockComment = false;
  let blockCommentStart: { line: number; col: number } | null = null;
  let inTripleQuote = false;
  let tripleQuoteStart: { line: number; col: number } | null = null;

  for (let lIdx = 0; lIdx < lines.length; lIdx++) {
    const ln = lines[lIdx];
    const lineNum = lIdx + 1;

    for (let c = 0; c < ln.length; c++) {
      const ch = ln[c];
      const next = ln[c + 1] ?? "";

      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          blockCommentStart = null;
          c += 1;
        }
        continue;
      }

      if (inTripleQuote) {
        if (ln.slice(c, c + 3) === '"""') {
          inTripleQuote = false;
          tripleQuoteStart = null;
          c += 2;
        }
        continue;
      }

      if (ch === "/" && next === "/") {
        break;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        blockCommentStart = { line: lineNum, col: c };
        c += 1;
        continue;
      }

      if ((grammar === "Java" || grammar === "Kotlin") && ln.slice(c, c + 3) === '"""') {
        inTripleQuote = true;
        tripleQuoteStart = { line: lineNum, col: c };
        c += 2;
        continue;
      }

      if (ch === '"' || ch === "'" || (ch === "`" && grammar.includes("Script"))) {
        const quote = ch;
        const startCol = c;
        c += 1;
        let closed = false;
        while (c < ln.length) {
          if (ln[c] === "\\") {
            c += 2;
            continue;
          }
          if (ln[c] === quote) {
            closed = true;
            break;
          }
          c += 1;
        }
        if (!closed && quote !== "`") {
          diags.push({
            line: lineNum,
            col: startCol,
            end_line: lineNum,
            end_col: ln.length,
            message: `Unterminated ${quote === '"' ? "string" : "character"} literal`,
            severity: "error",
          });
        }
        continue;
      }

      if (ch === "(" || ch === "[" || ch === "{") {
        stack.push({ ch, line: lineNum, col: c });
      } else if (ch === ")" || ch === "]" || ch === "}") {
        const expectedOpen = matchingOpen[ch];
        const top = stack[stack.length - 1];
        if (!top || top.ch !== expectedOpen) {
          diags.push({
            line: lineNum,
            col: c,
            end_line: lineNum,
            end_col: c + 1,
            message: top
              ? `Unexpected '${ch}', expected '${matchingClose[top.ch]}'`
              : `Unmatched closing '${ch}'`,
            severity: "error",
          });
        } else {
          stack.pop();
        }
      }
    }
  }

  if (inBlockComment && blockCommentStart) {
    diags.push({
      line: blockCommentStart.line,
      col: blockCommentStart.col,
      end_line: blockCommentStart.line,
      end_col: blockCommentStart.col + 2,
      message: "Unterminated block comment '/* ... */'",
      severity: "error",
    });
  }

  if (inTripleQuote && tripleQuoteStart) {
    diags.push({
      line: tripleQuoteStart.line,
      col: tripleQuoteStart.col,
      end_line: tripleQuoteStart.line,
      end_col: tripleQuoteStart.col + 3,
      message: 'Unterminated multi-line string literal """',
      severity: "error",
    });
  }

  for (const unclosed of stack.slice(-6)) {
    diags.push({
      line: unclosed.line,
      col: unclosed.col,
      end_line: unclosed.line,
      end_col: unclosed.col + 1,
      message: `Unclosed '${unclosed.ch}' (missing '${matchingClose[unclosed.ch]}')`,
      severity: "error",
    });
  }

  // Yellow warnings across languages
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const lineNum = i + 1;

    // Empty catch blocks
    const catchMatch = /\bcatch\s*\([^)]*\)\s*\{\s*\}/.exec(ln);
    if (catchMatch) {
      diags.push({
        line: lineNum,
        col: catchMatch.index,
        end_line: lineNum,
        end_col: catchMatch.index + catchMatch[0].length,
        message: "Empty catch block silently swallows exceptions",
        severity: "warning",
      });
    }

    // debugger statement in JS/TS
    if (grammar.includes("Script")) {
      const dbgMatch = /\bdebugger\b/.exec(ln);
      if (dbgMatch && !ln.trim().startsWith("//")) {
        diags.push({
          line: lineNum,
          col: dbgMatch.index,
          end_line: lineNum,
          end_col: dbgMatch.index + 8,
          message: "Unexpected 'debugger' statement left in code",
          severity: "warning",
        });
      }
    }

    // Empty CSS ruleset
    if (grammar === "CSS") {
      const emptyCss = /([^{}\s][^{}]*)\{\s*\}/.exec(ln);
      if (emptyCss) {
        diags.push({
          line: lineNum,
          col: emptyCss.index,
          end_line: lineNum,
          end_col: emptyCss.index + emptyCss[0].length,
          message: "Empty CSS ruleset has no declarations",
          severity: "warning",
        });
      }
    }
  }

  return diags;
}

export function createRegularDiagnosticsExtension(
  grammar: string,
  getPythonCtx?: () => PythonIntelContext
): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: number | null = null;
      destroyed = false;

      constructor(readonly view: EditorView) {
        this.schedule(140);
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.schedule(420);
        }
      }

      schedule(delayMs: number) {
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => void this.runCheck(), delayMs);
      }

      async runCheck() {
        if (this.destroyed) return;
        const ctx = getPythonCtx?.();
        if (ctx && !ctx.enableSyntaxDiagnostics) {
          this.view.dispatch({ effects: setDiagnosticsEffect.of([]) });
          return;
        }

        const code = this.view.state.doc.toString();
        if (grammar === "Python" && ctx) {
          const res = await queryPythonRuntime(ctx, code, 1, 0, "diagnostics");
          if (this.destroyed || !res) return;
          this.view.dispatch({
            effects: setDiagnosticsEffect.of(res.diagnostics || []),
          });
          return;
        }

        const diags =
          grammar === "JSON"
            ? checkJsonDiagnostics(code)
            : checkBracketAndLintDiagnostics(code, grammar);
        if (!this.destroyed) {
          this.view.dispatch({
            effects: setDiagnosticsEffect.of(diags),
          });
        }
      }

      destroy() {
        this.destroyed = true;
        if (this.timer !== null) window.clearTimeout(this.timer);
      }
    }
  );

  return [diagnosticsField, diagnosticsHoverTooltip, plugin];
}
