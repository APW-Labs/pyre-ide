import { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * Renders Atom's iconic subtle vertical wrap guide at `preferredLineLength` columns
 * using pure CSS gradients synced with CodeMirror's character width (`ch`).
 */
export function createWrapGuideExtension(columns: number): Extension {
  const col = Math.max(40, Math.min(200, columns));
  return EditorView.theme({
    ".cm-content": {
      backgroundImage: `linear-gradient(to right, transparent calc(${col}ch - 1px), var(--atom-indent-guide) calc(${col}ch - 1px), var(--atom-indent-guide) ${col}ch, transparent ${col}ch)`,
      backgroundRepeat: "no-repeat",
      backgroundSize: "100% 100%",
    },
  });
}
