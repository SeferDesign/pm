// What the editor's "/" menu inserts, and when its "@" menu opens and the Markdown link it writes. Pure text, so the menu itself (components/editor-complete.js)
// only has to show it.

/**
 * The blocks, in the order the menu lists them. `insert` is the text; `cursor` (default: its end) where the caret goes in it. `keywords` are other
 * words that find it. `icon` names a Lucide icon.
 */
export const blocks = [
  { id: 'h1', label: 'Heading 1', icon: 'Heading1', insert: '# ', keywords: 'title h1 #' },
  { id: 'h2', label: 'Heading 2', icon: 'Heading2', insert: '## ', keywords: 'subtitle h2 ##' },
  { id: 'h3', label: 'Heading 3', icon: 'Heading3', insert: '### ', keywords: 'h3 ###' },
  { id: 'check', label: 'Checklist', icon: 'ListChecks', insert: '- [ ] ', keywords: 'todo task box checkbox' },
  { id: 'bullets', label: 'Bullet list', icon: 'List', insert: '- ', keywords: 'ul unordered' },
  { id: 'numbers', label: 'Numbered list', icon: 'ListOrdered', insert: '1. ', keywords: 'ol ordered' },
  { id: 'quote', label: 'Quote', icon: 'Quote', insert: '> ', keywords: 'blockquote callout' },
  { id: 'code', label: 'Code block', icon: 'Code', insert: '```\n\n```', cursor: 4, keywords: 'fence snippet pre' },
  { id: 'divider', label: 'Divider', icon: 'Minus', insert: '---\n', keywords: 'rule line hr separator' },
  { id: 'table', label: 'Table', icon: 'Table', insert: '| Column | Column |\n| --- | --- |\n|  |  |\n', cursor: 36, keywords: 'grid rows columns' },
  { id: 'date', label: "Today's date", icon: 'CalendarDays', insert: null, keywords: 'day now' }
];

/** The blocks a typed word finds (what follows the "/"): every block for none, else those whose name or keywords have a word starting with it. */
export function matchBlocks(query) {
  const typed = String(query ?? '').trim().toLowerCase();
  if (!typed) return blocks;
  return blocks.filter((block) => `${block.label} ${block.keywords}`.toLowerCase().split(/\s+/).some((word) => word.startsWith(typed)));
}

/** `{ text, cursor }` to insert for a block, with `date` (YYYY-MM-DD) for the date block. */
export function blockText(block, date) {
  const text = block.insert ?? date;
  return { text, cursor: block.cursor ?? text.length };
}

/** What is being looked for at the end of `before` (a line up to the cursor), after "@" or "[[" at the start of a word; `from` is where the trigger starts. */
export function mentionAt(before) {
  const found = /(^|[\s(])(@|\[\[)([^@[\]\n]{0,40})$/.exec(before);
  return found && { from: found.index + found[1].length, trigger: found[2], query: found[3] };
}

/** The pm page a link in a note points at, as a path. */
export const pagePath = (kind, item) => ({ task: `/tasks/${item.id}`, project: `/projects/${item.id}`, client: `/clients/${item.slug}`, note: `/notes/${item.id}` })[kind];

/** `[Title](https://pm.example.com/tasks/51)`: the link the "@" menu writes, in the page's own address so the same text works on the Mac and in other apps. */
export function mentionLink(kind, item, title, origin) {
  const words = String(title ?? '').replace(/\s+/g, ' ').trim().replace(/([[\]\\])/g, '\\$1') || 'Link';
  return `[${words}](${origin}${pagePath(kind, item)})`;
}
