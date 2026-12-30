'use client';

import { useEffect, useRef } from 'react';
import { minimalSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderText } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { toast } from 'sonner';
import { checklistEnter } from '../lib/checklist-enter.js';
import { checkboxes, toggleCaretBox } from './editor-checkboxes.js';
import { completionStatus } from '@codemirror/autocomplete';
import { dismissMention, editorMenus, linkMenus } from './editor-complete.js';
import { linkSelection, pasteLink, shiftList, toggleMark } from '../lib/markdown-format.js';
import { imageFilesOf, imageMarkdown, uploadImage, uploadingMarkdown } from '../lib/images.js';

// Markdown source, lightly styled so it reads like the document it will be: headings larger, emphasis shown, code in
// monospace, the markup itself muted. The text is never rewritten, so a file from Obsidian comes back exactly as it went.
const markdownStyle = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.45em', fontWeight: '700' },
  { tag: tags.heading2, fontSize: '1.25em', fontWeight: '700' },
  { tag: tags.heading3, fontSize: '1.1em', fontWeight: '650' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '650' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--info)' },
  { tag: tags.monospace, fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: '0.92em' },
  { tag: tags.quote, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--muted-foreground)' }
]);

const theme = EditorView.theme({
  '&': { color: 'var(--foreground)', backgroundColor: 'transparent', fontSize: '15px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.65' },
  '.cm-content': { padding: '12px 0', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0 2px' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-selectionLayer .cm-selectionBackground': { background: 'color-mix(in oklab, var(--muted-foreground) 30%, transparent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { background: 'color-mix(in oklab, var(--info) 35%, transparent)' },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
  // Checklist boxes: clicked to tick; a ticked line is muted.
  '.cm-task-box': { cursor: 'pointer', color: 'var(--info)', fontFamily: 'var(--font-mono, ui-monospace, monospace)' },
  '.cm-task-box-done': { color: 'var(--success)' },
  '.cm-task-done': { color: 'var(--muted-foreground)' },
  // The "/" and "@" menus.
  // eslint-disable-next-line brand/no-color-literals -- a shadow: the brand has no shadow role yet
  '.cm-tooltip.cm-tooltip-autocomplete': { fontFamily: 'var(--font-sans, inherit)', backgroundColor: 'var(--popover, var(--card))', color: 'var(--popover-foreground, var(--foreground))', border: '1px solid var(--border)', borderRadius: '10px', padding: '4px', boxShadow: '0 8px 24px rgb(0 0 0 / 0.25)' },
  // A long title is cut short rather than pushing what it belongs to off the end.
  '.cm-tooltip-autocomplete .cm-completionLabel': { minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // No wider than a phone (less the margins of a dialog around the editor, which would clip it).
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-sans, inherit)', maxHeight: '18em', maxWidth: 'min(32em, calc(100vw - 5rem))', minWidth: 'min(250px, calc(100vw - 5rem))' },
  '.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 8px', borderRadius: '6px', lineHeight: '1.3' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground, var(--foreground))' },
  '.cm-menu-icon': { display: 'inline-flex', color: 'var(--muted-foreground)' },
  '.cm-completionLabel': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '.cm-completionDetail': { marginLeft: 'auto', paddingLeft: '12px', fontStyle: 'normal', color: 'var(--muted-foreground)', fontSize: '12px', whiteSpace: 'nowrap' },
  // Find (⌘F), in the page's colors.
  '.cm-panels': { backgroundColor: 'var(--card)', color: 'var(--foreground)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-search': { fontSize: '13px' },
  '.cm-search input.cm-textfield': { backgroundColor: 'var(--background)', color: 'var(--foreground)', border: '1px solid var(--input)', borderRadius: '6px', padding: '2px 6px' },
  '.cm-search button': { backgroundColor: 'var(--card)', backgroundImage: 'none', color: 'var(--foreground)', border: '1px solid var(--border)', borderRadius: '6px', padding: '2px 8px' },
  '.cm-search label': { color: 'var(--muted-foreground)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in oklab, var(--warning) 35%, transparent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in oklab, var(--info) 45%, transparent)' }
});

// Writing keystrokes (lib/markdown-format.js): ⌘B bold, ⌘I italic, ⇧⌘K link, Tab and Shift-Tab in a list.
const edit = (make) => (view) => {
  const doc = view.state.doc.toString();
  view.dispatch(view.state.changeByRange((range) => {
    const done = make(doc, range.from, range.to);
    return { changes: { from: done.from, to: done.to, insert: done.insert }, range: EditorSelection.range(done.anchor, done.head) };
  }), { scrollIntoView: true, userEvent: 'input' });
  return true;
};
// Tab only moves a list's items; anywhere else it is left alone to move focus on, so the page stays usable from the keyboard.
const shift = (direction) => (view) => {
  const { from, to } = view.state.selection.main;
  const changes = shiftList(view.state.doc.toString(), from, to, direction);
  if (!changes) return false;
  if (changes.length) view.dispatch({ changes, userEvent: 'input.indent' });
  return true;
};
const writingKeys = [
  { key: 'Mod-b', run: edit((doc, from, to) => toggleMark(doc, from, to, '**')) },
  { key: 'Mod-i', run: edit((doc, from, to) => toggleMark(doc, from, to, '_')) },
  // ⌘K belongs to the search palette.
  { key: 'Mod-Shift-k', run: edit(linkSelection) },
  { key: 'Tab', run: shift(1), shift: shift(-1) },
  // The keyboard's way to tick a box (a mouse clicks it).
  { key: 'Mod-Shift-x', run: toggleCaretBox }
];

// Enter in a checklist item: the next item, or the end of the list on an empty one (lib/checklist-enter.js).
function enterInChecklist(view) {
  const range = view.state.selection.main;
  // An open menu takes Enter.
  if (!range.empty || completionStatus(view.state) === 'active') return false;
  const line = view.state.doc.lineAt(range.head);
  const action = checklistEnter(line.text, range.head - line.from);
  if (!action) return false;
  if (action.kind === 'end') {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: '' }, selection: { anchor: line.from }, userEvent: 'input' });
  } else {
    view.dispatch({
      changes: { from: range.head, insert: action.insert },
      selection: { anchor: range.head + action.insert.length },
      scrollIntoView: true,
      userEvent: 'input'
    });
  }
  return true;
}

let uploads = 0;

// Pictures pasted or dropped: each is written as a placeholder at once, then swapped for its address when it is kept (or taken
// away again, with the reason, when it cannot be). The text keeps working while they upload.
function insertImages(view, files, at = view.state.selection.main) {
  const markers = files.map(() => uploadingMarkdown(++uploads));
  const lineStart = view.state.doc.lineAt(at.from).from === at.from;
  const insert = `${lineStart ? '' : '\n'}${markers.join('\n')}\n`;
  view.dispatch({ changes: { from: at.from, to: at.to, insert }, selection: { anchor: at.from + insert.length }, scrollIntoView: true, userEvent: 'input.paste' });
  files.forEach(async (file, index) => {
    let replacement = '';
    try {
      replacement = imageMarkdown(await uploadImage(file));
    } catch (error) {
      toast.error('Could not add the picture', { description: error.message });
    }
    // The editor may have been closed meanwhile, and the person may have deleted the placeholder.
    if (!view.dom.isConnected) return;
    const doc = view.state.doc;
    const found = doc.toString().indexOf(markers[index]);
    if (found < 0) return;
    let end = found + markers[index].length;
    // A placeholder with nothing to put in its place takes its line with it.
    if (!replacement && doc.sliceString(end, end + 1) === '\n') end += 1;
    view.dispatch({ changes: { from: found, to: end, insert: replacement }, userEvent: 'input' });
  });
}

const pictures = EditorView.domEventHandlers({
  paste(event, view) {
    const files = imageFilesOf(event.clipboardData);
    if (!files.length) {
      // An address pasted over some words makes them a link.
      const range = view.state.selection.main;
      const link = range.empty ? null : pasteLink(view.state.sliceDoc(range.from, range.to), event.clipboardData?.getData('text/plain'));
      if (!link) return false;
      event.preventDefault();
      view.dispatch({ changes: { from: range.from, to: range.to, insert: link }, selection: { anchor: range.from + link.length }, userEvent: 'input.paste' });
      return true;
    }
    event.preventDefault();
    insertImages(view, files);
    return true;
  },
  drop(event, view) {
    const files = imageFilesOf(event.dataTransfer);
    if (!files.length) return false;
    event.preventDefault();
    const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
    insertImages(view, files, { from: at, to: at });
    return true;
  }
});

/**
 * A Markdown editor (CodeMirror 6). `onChange(text)` on every edit; `onSelection(text)` with the highlighted text ('' for
 * none). The initial `value` is read once; give the component a new `key` to load other text. `minHeight` (a CSS length)
 * keeps a short text from collapsing the box, and the whole box takes the click. `menus` adds the "/" and "@" menus and clickable checklist boxes (for a note); `links` only the "@" one, for text that stays in pm.
 * `controls` is a ref the editor fills with `replaceText(text)`; `onCaret(from, to)` says where the caret or selection is; `onSaveClose` is ⌘↩; `spellcheck` turns the browser's off; `autoFocus` puts the cursor at the end of the text as it opens. A picture pasted or dropped in is shrunk, kept
 * by pm and written into the text as `![image](address)`.
 */
export default function MarkdownEditor({ value, onChange, onSelection, onCaret, onSave, onSaveClose, controls, menus = false, links = false, find = false, spellcheck = true, placeholder = 'Start writing…', className = '', ariaLabel = 'Note', minHeight = null, autoFocus = false }) {
  const host = useRef(null);
  const view = useRef(null);
  const spelling = useRef(new Compartment());
  const linking = useRef(new Compartment());
  const handlers = useRef({ onChange, onSelection, onCaret, onSave, onSaveClose });
  handlers.current = { onChange, onSelection, onCaret, onSave, onSaveClose };

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          minimalSetup,
          // The menus come first, so Enter chooses an entry while one is open.
          linking.current.of(menus ? editorMenus : links ? linkMenus : []),
          Prec.highest(keymap.of([{ key: 'Enter', run: enterInChecklist }])),
          Prec.high(keymap.of([...writingKeys,
            ...(onSave ? [{ key: 'Mod-s', preventDefault: true, run: () => { handlers.current.onSave?.(); return true; } }] : []),
            ...(onSaveClose ? [{ key: 'Mod-Enter', preventDefault: true, run: () => { handlers.current.onSaveClose?.(); return true; } }] : [])])),
          ...(menus ? checkboxes : []),
          // Find: a long note draws only the lines near the screen, so the browser's own find cannot see the rest.
          ...(find ? [search({ top: true }), keymap.of(searchKeymap)] : []),
          markdown(),
          pictures,
          syntaxHighlighting(markdownStyle),
          EditorView.lineWrapping,
          placeholderText(placeholder),
          theme,
          ...(minHeight ? [EditorView.theme({ '.cm-content': { minHeight } })] : []),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, autocorrect: 'on', autocapitalize: 'sentences' }),
          spelling.current.of(EditorView.contentAttributes.of({ spellcheck: spellcheck ? 'true' : 'false' })),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlers.current.onChange?.(update.state.doc.toString());
            if (update.docChanged || update.selectionSet) {
              const range = update.state.selection.main;
              handlers.current.onSelection?.(range.empty ? '' : update.state.sliceDoc(range.from, range.to));
              handlers.current.onCaret?.(range.from, range.to);
            }
          })
        ]
      })
    });
    view.current = editor;
    if (autoFocus) { editor.dispatch({ selection: { anchor: editor.state.doc.length } }); editor.focus(); }
    // For the page around the editor: change the whole text as an edit (so undo still works, and the text keeps saving as it does when typed).
    if (controls) controls.current = { replaceText: (next) => replaceText(editor, next) };
    return () => { if (controls) controls.current = null; view.current = null; editor.destroy(); };
    // The editor owns its text after the first render; a new `key` starts it over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Where the text goes can change while it is written (New task's place), and with it whether it can link.
  useEffect(() => {
    view.current?.dispatch({ effects: linking.current.reconfigure(menus ? editorMenus : links ? linkMenus : []) });
  }, [menus, links]);

  // Esc closes an open menu and nothing else: a dialog around the editor hears the key first unless it is taken here.
  useEffect(() => {
    const onEscape = (event) => {
      if (event.key !== 'Escape' || !view.current?.hasFocus || !dismissMention(view.current)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, []);

  // Spellcheck can be turned off and on while the editor stays as it is.
  useEffect(() => {
    view.current?.dispatch({ effects: spelling.current.reconfigure(EditorView.contentAttributes.of({ spellcheck: spellcheck ? 'true' : 'false' })) });
  }, [spellcheck]);

  return <div ref={host} className={className} />;
}

/** Makes the editor's text `next` with the smallest change (what differs between the two), so undo, the caret and the scroll position stay. */
function replaceText(editor, next) {
  const current = editor.state.doc.toString();
  if (current === next) return false;
  let start = 0;
  while (start < current.length && start < next.length && current[start] === next[start]) start += 1;
  let end = 0;
  while (end < current.length - start && end < next.length - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  editor.dispatch({ changes: { from: start, to: current.length - end, insert: next.slice(start, next.length - end) }, userEvent: 'input' });
  return true;
}
