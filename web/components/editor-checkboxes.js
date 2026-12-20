import { EditorView, Decoration, ViewPlugin } from '@codemirror/view';
import { RangeSetBuilder } from '@codemirror/state';
import { boxIn } from '../lib/checklist.js';

// Checklist boxes in the writing view: a box is clicked to tick it (the text changes from `[ ]` to `[x]`, which is the whole edit), and a
// ticked line is muted. The text itself is never rewritten, so the file on the Mac stays plain Markdown.

const open = Decoration.mark({ class: 'cm-task-box' });
const done = Decoration.mark({ class: 'cm-task-box cm-task-box-done' });
const doneLine = Decoration.line({ class: 'cm-task-done' });

function decorate(view) {
  const builder = new RangeSetBuilder();
  let last = -1;
  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to;) {
      const line = view.state.doc.lineAt(at);
      if (line.from > last) {
        last = line.from;
        const box = boxIn(line.text);
        if (box) {
          if (box.done) builder.add(line.from, line.from, doneLine);
          builder.add(line.from + box.from, line.from + box.to, box.done ? done : open);
        }
      }
      at = line.to + 1;
    }
  }
  return builder.finish();
}

/** Flips the box on a line of the editor (`[ ]` ↔ `[x]`); false when the line has none. */
export function toggleBox(view, lineFrom) {
  const line = view.state.doc.lineAt(lineFrom);
  const box = boxIn(line.text);
  if (!box) return false;
  view.dispatch({ changes: { from: line.from + box.from + 1, to: line.from + box.from + 2, insert: box.done ? ' ' : 'x' }, userEvent: 'input' });
  return true;
}

/** The box on the caret's line, for the keyboard (⇧⌘X). */
export const toggleCaretBox = (view) => toggleBox(view, view.state.selection.main.head);

export const checkboxes = [
  ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = decorate(view); }
    update(update) { if (update.docChanged || update.viewportChanged) this.decorations = decorate(update.view); }
  }, { decorations: (plugin) => plugin.decorations }),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || event.detail > 1) return false;
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (at === null) return false;
      const line = view.state.doc.lineAt(at);
      const box = boxIn(line.text);
      if (!box) return false;
      // Only a click on the box itself, not beside it: the caret is placed there as anywhere else.
      const left = view.coordsAtPos(line.from + box.from);
      const right = view.coordsAtPos(line.from + box.to);
      if (!left || !right || event.clientX < left.left || event.clientX > right.left || event.clientY < left.top || event.clientY > left.bottom) return false;
      event.preventDefault();
      return toggleBox(view, line.from);
    }
  })
];
