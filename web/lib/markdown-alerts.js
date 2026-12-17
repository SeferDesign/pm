/**
 * GitHub's alerts in Markdown: a quote whose first line is `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` is a
 * callout. The Mac and iPhone apps read the same marker (apple/PM/UI/MarkdownView.swift), so a text looks alike everywhere.
 */
export const ALERTS = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };

const marker = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\r?\n|$)/i;

/** The alert a quote's first text opens (`{ kind: 'note', rest }`, `rest` being the text after the marker line), or null. */
export function alertOf(text) {
  const found = marker.exec(String(text || ''));
  return found ? { kind: found[1].toLowerCase(), rest: text.slice(found[0].length) } : null;
}

function title(kind) {
  return { type: 'paragraph', data: { hProperties: { className: ['md-alert-title'] } }, children: [{ type: 'text', value: ALERTS[kind] }] };
}

function visit(node) {
  if (!node.children) return;
  if (node.type === 'blockquote') {
    const [first, ...others] = node.children;
    const text = first?.type === 'paragraph' ? first.children?.[0] : null;
    const found = text?.type === 'text' ? alertOf(text.value) : null;
    if (found) {
      if (found.rest) text.value = found.rest;
      else first.children.shift();
      const body = first.children.length ? [first, ...others] : others;
      node.data = { hName: 'div', hProperties: { className: ['md-alert', `md-alert-${found.kind}`] } };
      node.children = [title(found.kind), ...body];
    }
  }
  node.children.forEach(visit);
}

/** A remark plugin: turns a quote that opens with an alert marker into a callout (a `div.md-alert` with its title). */
export default function remarkAlerts() {
  return (tree) => visit(tree);
}
