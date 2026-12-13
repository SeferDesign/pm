// Pressing Enter in a checklist item (`- [ ] buy milk`) starts the next one at the same indent: `- [ ] `, with the box empty. On an
// empty item it ends the list instead, as Enter does in any editor. CodeMirror's Markdown mode already continues plain bullets
// and numbers, but it does not know checkboxes, so this covers just those.

const item = /^(\s*)([-*+]|(\d+)([.)]))(\s+)\[[ xX]\](\s+|$)/;

/**
 * What Enter does with the cursor at `column` of `line`: `{ kind: 'continue', insert }` (the text to put at the cursor: a line break
 * and the next item's start), `{ kind: 'end' }` (the item is empty: take its marker away), or null when the line is not a
 * checklist item or the cursor is inside its marker, where Enter keeps its usual meaning.
 */
export function checklistEnter(line, column) {
  const found = String(line ?? '').match(item);
  if (!found || column < found[0].length) return null;
  if (!line.slice(found[0].length).trim()) return { kind: 'end' };
  const [, indent, marker, number, delimiter, gap] = found;
  const next = number === undefined ? marker : `${Number(number) + 1}${delimiter}`;
  return { kind: 'continue', insert: `\n${indent}${next}${gap}[ ] ` };
}
