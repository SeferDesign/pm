// Keystrokes for writing Markdown (bold, italic, a link, a list's indent), as pure functions of the text and the selection so the editor
// only has to apply them. Each says what to change as `{ from, to, insert }` (the text in `from`…`to` is replaced), with where the
// selection ends up (`anchor`, `head`) when that is not where the change would leave it.

/** Wraps the selection in `mark` (`**` for bold, `_` for italic), or takes the mark off when it is already there. Nothing selected: an empty pair, cursor between. */
export function toggleMark(doc, from, to, mark) {
  const selected = doc.slice(from, to);
  const width = mark.length;
  if (from !== to && doc.slice(from - width, from) === mark && doc.slice(to, to + width) === mark) {
    return { from: from - width, to: to + width, insert: selected, anchor: from - width, head: to - width };
  }
  if (selected.length > 2 * width && selected.startsWith(mark) && selected.endsWith(mark)) {
    const inner = selected.slice(width, -width);
    return { from, to, insert: inner, anchor: from, head: from + inner.length };
  }
  return { from, to, insert: `${mark}${selected}${mark}`, anchor: from + width, head: from + width + selected.length };
}

const address = /^https?:\/\/\S+$/i;

/** A link from the selection: the words become its text with the cursor in the address; a selected address becomes the link's address with the cursor in its text. */
export function linkSelection(doc, from, to) {
  const selected = doc.slice(from, to);
  if (address.test(selected.trim())) return { from, to, insert: `[](${selected.trim()})`, anchor: from + 1, head: from + 1 };
  const at = from + 1 + selected.length + 2;
  return { from, to, insert: `[${selected}]()`, anchor: at, head: at };
}

/** Pasting an address over some selected words makes them a link; null for any other paste. */
export function pasteLink(selected, pasted) {
  const link = String(pasted ?? '').trim();
  if (!selected || /\n/.test(selected) || !address.test(link)) return null;
  return `[${selected}](${link})`;
}

const listItem = /^(\s*)([-*+]|\d+[.)])(\s+)/;

/**
 * Tab and Shift-Tab on list items: indent or outdent every selected line that is one (two spaces under a bullet, three under a number),
 * as one change per line. Null when none of the lines is a list item, so Tab keeps moving focus on the page.
 */
export function shiftList(doc, from, to, direction) {
  const start = doc.lastIndexOf('\n', from - 1) + 1;
  const changes = [];
  let any = false;
  let at = start;
  const stop = doc.indexOf('\n', to > from && doc[to - 1] === '\n' ? to - 1 : to);
  for (const line of doc.slice(start, stop < 0 ? doc.length : stop).split('\n')) {
    const item = line.match(listItem);
    if (item) {
      any = true;
      const width = /\d/.test(item[2]) ? 3 : 2;
      if (direction > 0) changes.push({ from: at, to: at, insert: ' '.repeat(width) });
      else {
        const take = Math.min(width, line.match(/^ */)[0].length) || (line.startsWith('\t') ? 1 : 0);
        if (take) changes.push({ from: at, to: at + take, insert: '' });
      }
    }
    at += line.length + 1;
  }
  return any ? changes : null;
}

/** How many words a text has. */
export function wordCount(text) {
  return String(text ?? '').match(/\S+/g)?.length ?? 0;
}
