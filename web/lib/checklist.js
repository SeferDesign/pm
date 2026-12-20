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

// ----------------------------------------------------------------------------------------------------- progress and tasks

// A checklist box is counted as these exact pieces of text: the API counts the same ones in SQL (api/src/pm-notes.js `checkTokens`), so a
// note's "3 of 5 done" reads the same in a list as on its page.
const openTokens = ['- [ ]', '* [ ]', '+ [ ]'];
const doneTokens = ['- [x]', '- [X]', '* [x]', '* [X]', '+ [x]', '+ [X]'];

/** How many boxes a text has, and how many are ticked: `{ done, total }`, or null when it has none. */
export function checkCounts(text) {
  const source = String(text ?? '');
  const count = (tokens) => tokens.reduce((sum, token) => sum + source.split(token).length - 1, 0);
  const done = count(doneTokens);
  const total = done + count(openTokens);
  return total ? { done, total } : null;
}

/** "3 of 5 done" for `{ done, total }` (null: nothing). */
export const checkLabel = (checks) => (checks ? `${checks.done} of ${checks.total} done` : null);

const unticked = /^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s*(.*)$/;
const madeTask = /\/tasks\/\d+/;

/**
 * The unticked boxes of the lines from `from` to `to` (character positions; a caret is just one line): `[{ line, title }]` with `line` 1-based.
 * A box that already links to a pm task, or has no words, is left out, so a line is not made a task twice.
 */
export function taskItems(text, from, to = from) {
  const source = String(text ?? '');
  const first = source.slice(0, from).split('\n').length;
  const last = source.slice(0, Math.max(from, to)).split('\n').length;
  const lines = source.split('\n');
  const found = [];
  for (let line = first; line <= last; line += 1) {
    const match = unticked.exec(lines[line - 1] ?? '');
    const title = match?.[1].trim();
    if (title && !madeTask.test(title)) found.push({ line, title });
  }
  return found;
}

/** The text with ` → [Task 51](address)` added to each line of `made` (`[{ line, id }]`), in the page's own address. */
export function withTaskLinks(text, made, origin) {
  const lines = String(text ?? '').split('\n');
  for (const { line, id } of made) {
    if (lines[line - 1] !== undefined) lines[line - 1] = `${lines[line - 1].replace(/\s+$/, '')} → [Task ${id}](${origin}/tasks/${id})`;
  }
  return lines.join('\n');
}

/** Where the box of a line is: `{ from, to, done }` as character positions in the line (`to` is after the `]`), or null for a line without one. */
export function boxIn(lineText) {
  const match = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/.exec(lineText ?? '');
  return match ? { from: match[1].length, to: match[1].length + 3, done: match[2] !== ' ' } : null;
}
