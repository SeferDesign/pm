'use client';

import { useEffect, useRef } from 'react';
import { minimalSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderText } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { checklistEnter } from '../lib/checklist-enter.js';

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

/**
 * A Markdown editor (CodeMirror 6). `onChange(text)` on every edit; `onSelection(text)` with the highlighted text ('' for
 * none). The initial `value` is read once; give the component a new `key` to load other text. `minHeight` (a CSS length)
 * keeps a short text from collapsing the box, and the whole box takes the click.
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
