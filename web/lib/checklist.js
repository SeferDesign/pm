// Ticking a checkbox in a rendered Markdown text is an edit of its source: the `[ ]` or `[x]` on that line is flipped and
// nothing else changes, so the text can be saved as it would be after typing the change.

const task = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** The source with the checkbox on this line (1-based) flipped; the source itself when that line has none. */
export function toggleCheckbox(source, line) {
  const lines = String(source ?? '').split('\n');
  const found = lines[line - 1]?.match(task);
  if (!found) return source;
  lines[line - 1] = lines[line - 1].replace(task, `$1${found[2] === ' ' ? 'x' : ' '}$3`);
  return lines.join('\n');
}

/**
 * Whether the server kept a description as sent. It stores Markdown with line feeds, and nothing at all for blank text. A server
 * that has not been updated to take a description ignores it and answers with the old one, which this catches.
 */
export function descriptionSaved(sent, got) {
  const clean = (text) => String(text ?? '').replace(/\r\n/g, '\n');
  const expected = clean(sent).trim() ? clean(sent) : '';
  return clean(got) === expected;
}
