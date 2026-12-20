import { autocompletion } from '@codemirror/autocomplete';
import { __iconData as calendarDays } from 'lucide-react/icons/calendar-days';
import { __iconData as circle } from 'lucide-react/icons/circle';
import { __iconData as code } from 'lucide-react/icons/code';
import { __iconData as folderKanban } from 'lucide-react/icons/folder-kanban';
import { __iconData as heading1 } from 'lucide-react/icons/heading-1';
import { __iconData as heading2 } from 'lucide-react/icons/heading-2';
import { __iconData as heading3 } from 'lucide-react/icons/heading-3';
import { __iconData as list } from 'lucide-react/icons/list';
import { __iconData as listChecks } from 'lucide-react/icons/list-checks';
import { __iconData as listOrdered } from 'lucide-react/icons/list-ordered';
import { __iconData as minus } from 'lucide-react/icons/minus';
import { __iconData as notebookPen } from 'lucide-react/icons/notebook-pen';
import { __iconData as quote } from 'lucide-react/icons/quote';
import { __iconData as table } from 'lucide-react/icons/table';
import { __iconData as users } from 'lucide-react/icons/users';
import { apiFetch } from '../lib/client-api.js';
import { today } from '../lib/format.js';
import { blockText, matchBlocks, mentionLink } from '../lib/editor-blocks.js';

// The editor's two menus, as CodeMirror completions: "/" at the start of a line (or after a space) lists blocks to insert, and "@" (or "[[")
// searches pm for a client, project, task or note and writes a link to it (lib/editor-blocks.js says what each writes).

const icons = { Heading1: heading1, Heading2: heading2, Heading3: heading3, ListChecks: listChecks, List: list, ListOrdered: listOrdered, Quote: quote, Code: code,
  Minus: minus, Table: table, CalendarDays: calendarDays, task: listChecks, project: folderKanban, client: users, note: notebookPen, none: circle };

// A Lucide icon as an element for a menu row (the menu is CodeMirror's, outside React).
function iconElement(name) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  for (const [tag, attributes] of (icons[name] || icons.none).node) {
    const part = document.createElementNS(svgNS, tag);
    for (const [key, value] of Object.entries(attributes)) if (key !== 'key') part.setAttribute(key, value);
    svg.append(part);
  }
  return svg;
}

function slashSource(context) {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const found = /(^|\s)\/(\w*)$/.exec(before);
  if (!found) return null;
  const slash = context.pos - found[2].length - 1;
  const options = matchBlocks(found[2]).map((block) => ({
    label: block.label,
    type: block.icon,
    apply(view, _completion, _from, to) {
      const { text, cursor } = blockText(block, today());
      view.dispatch({ changes: { from: slash, to, insert: text }, selection: { anchor: slash + cursor }, scrollIntoView: true, userEvent: 'input.complete' });
    }
  }));
  return options.length ? { from: slash + 1, options, filter: false } : null;
}

let clientList = null;

async function searchPm(query) {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    clientList ||= await apiFetch('/clients').catch(() => []);
    const notes = await apiFetch('/notes/pm?limit=5').catch(() => []);
    return [
      ...clientList.slice(0, 5).map((item) => ({ kind: 'client', item, title: item.name, detail: 'Client' })),
      ...notes.map((item) => ({ kind: 'note', item, title: item.title, detail: 'Note' }))
    ];
  }
  const [found, notes] = await Promise.all([
    apiFetch(`/search?q=${encodeURIComponent(trimmed)}`).catch(() => ({ tasks: [], projects: [], clients: [] })),
    apiFetch(`/notes/pm?q=${encodeURIComponent(trimmed)}&limit=5`).catch(() => [])
  ]);
  return [
    ...found.clients.slice(0, 4).map((item) => ({ kind: 'client', item, title: item.name, detail: 'Client' })),
    ...found.projects.slice(0, 4).map((item) => ({ kind: 'project', item, title: item.name, detail: ['Project', item.client_name].filter(Boolean).join(' · ') })),
    ...found.tasks.slice(0, 6).map((item) => ({ kind: 'task', item, title: item.title, detail: ['Task', item.project_name || item.client_name].filter(Boolean).join(' · ') })),
    ...notes.map((item) => ({ kind: 'note', item, title: item.title, detail: 'Note' }))
  ];
}

async function mentionSource(context) {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const found = /(^|[\s(])(@|\[\[)([^@[\]\n]{0,40})$/.exec(before);
  if (!found) return null;
  const from = context.pos - found[2].length - found[3].length;
  // Wait for a pause in typing before asking pm.
  await new Promise((resolve) => { setTimeout(resolve, 180); });
  if (context.aborted) return null;
  const results = await searchPm(found[3]);
  if (context.aborted || !results.length) return null;
  const origin = window.location.origin;
  return {
    from,
    filter: false,
    options: results.map(({ kind, item, title, detail }) => ({
      label: title,
      detail,
      type: kind,
      apply(view, _completion, start, end) {
        const text = mentionLink(kind, item, title, origin);
        view.dispatch({ changes: { from: start, to: end, insert: text }, selection: { anchor: start + text.length }, scrollIntoView: true, userEvent: 'input.complete' });
      }
    }))
  };
}

export const editorMenus = autocompletion({
  override: [slashSource, mentionSource],
  icons: false,
  closeOnBlur: true,
  addToOptions: [{ position: 20, render: (completion) => { const holder = document.createElement('span'); holder.className = 'cm-menu-icon'; holder.append(iconElement(completion.type)); return holder; } }]
});
