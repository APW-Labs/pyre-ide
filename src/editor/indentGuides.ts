import { Extension, RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

function buildIndentGuideDecorations(view: EditorView, tabSize: number): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const guideMark = Decoration.mark({ class: "cm-atom-indent-guide" });
  const step = Math.max(2, tabSize);

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const text = line.text;
      let spaceCount = 0;
      while (spaceCount < text.length && text[spaceCount] === " ") {
        spaceCount += 1;
      }

      if (spaceCount >= step) {
        for (let offset = 0; offset + step <= spaceCount; offset += step) {
          builder.add(line.from + offset, line.from + offset + step, guideMark);
        }
      }

      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }

  return builder.finish();
}

export function createIndentGuidesExtension(tabSize: number): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildIndentGuideDecorations(view, tabSize);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildIndentGuideDecorations(update.view, tabSize);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}
