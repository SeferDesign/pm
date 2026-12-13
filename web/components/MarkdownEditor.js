'use client';

import { useEffect, useRef } from 'react';
import { minimalSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderText } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { toast } from 'sonner';
import { checklistEnter } from '../lib/checklist-enter.js';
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
  '.cm-placeholder': { color: 'var(--muted-foreground)' }
});

// Enter in a checklist item: the next item, or the end of the list on an empty one (lib/checklist-enter.js).
function enterInChecklist(view) {
  const range = view.state.selection.main;
  if (!range.empty) return false;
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
    if (!files.length) return false;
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
 * keeps a short text from collapsing the box, and the whole box takes the click. A picture pasted or dropped in is shrunk, kept
 * by pm and written into the text as `![image](address)`.
 */
export default function MarkdownEditor({ value, onChange, onSelection, placeholder = 'Start writing…', className = '', ariaLabel = 'Note', minHeight = null }) {
  const host = useRef(null);
  const handlers = useRef({ onChange, onSelection });
  handlers.current = { onChange, onSelection };

  useEffect(() => {
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          minimalSetup,
          Prec.highest(keymap.of([{ key: 'Enter', run: enterInChecklist }])),
          markdown(),
          pictures,
          syntaxHighlighting(markdownStyle),
          EditorView.lineWrapping,
          placeholderText(placeholder),
          theme,
          ...(minHeight ? [EditorView.theme({ '.cm-content': { minHeight } })] : []),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlers.current.onChange?.(update.state.doc.toString());
            if (update.docChanged || update.selectionSet) {
              const range = update.state.selection.main;
              handlers.current.onSelection?.(range.empty ? '' : update.state.sliceDoc(range.from, range.to));
            }
          })
        ]
      })
    });
    return () => view.destroy();
    // The editor owns its text after the first render; a new `key` starts it over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} className={className} />;
}
