// A line-by-line comparison of two texts, for showing how a conflict copy differs from the note it was made from.

/** The lines that differ: `[{ type: 'same' | 'del' | 'add', text }]`, `del` only in `before`, `add` only in `after` (longest common lines kept). */
export function lineDiff(before, after) {
  const a = String(before ?? '').split('\n');
  const b = String(after ?? '').split('\n');
  // Lines both ends share are skipped first, so the table below only covers what is between them.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const left = a.slice(head, a.length - tail);
  const right = b.slice(head, b.length - tail);
  const table = Array.from({ length: left.length + 1 }, () => new Array(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const middle = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) { middle.push({ type: 'same', text: left[i] }); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) { middle.push({ type: 'del', text: left[i] }); i += 1; }
    else { middle.push({ type: 'add', text: right[j] }); j += 1; }
  }
  for (; i < left.length; i += 1) middle.push({ type: 'del', text: left[i] });
  for (; j < right.length; j += 1) middle.push({ type: 'add', text: right[j] });
  return [...a.slice(0, head).map((text) => ({ type: 'same', text })), ...middle, ...a.slice(a.length - tail).map((text) => ({ type: 'same', text }))];
}

/**
 * What to show of a diff: the changed lines with `context` unchanged ones around them, the rest folded into `{ type: 'skip', count }`.
 * Texts too long to compare (over `limit` lines each) are not compared: `null`.
 */
export function changedLines(before, after, { context = 1, limit = 1500 } = {}) {
  if (String(before ?? '').split('\n').length > limit || String(after ?? '').split('\n').length > limit) return null;
  const lines = lineDiff(before, after);
  const keep = lines.map((line) => line.type !== 'same');
  const near = keep.map((_, index) => keep.slice(Math.max(0, index - context), index + context + 1).some(Boolean));
  const shown = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    if (near[index]) {
      if (skipped) { shown.push({ type: 'skip', count: skipped }); skipped = 0; }
      shown.push(line);
    } else skipped += 1;
  });
  if (skipped) shown.push({ type: 'skip', count: skipped });
  return shown.some((line) => line.type === 'del' || line.type === 'add') ? shown : [];
}
