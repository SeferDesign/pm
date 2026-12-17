'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cleanTitle } from '../lib/format.js';

const heading = 'min-w-0 text-xl font-semibold leading-tight sm:text-2xl';

/**
 * A task's title on its own page. Click it and type: leaving the field (or Enter) saves a changed title at the task's source,
 * and nothing is sent when it is the same or empty. Escape puts the old title back. `onSave` takes the new title.
 */
export default function EditableTitle({ title, editable, onSave }) {
  const [draft, setDraft] = useState(title);
  const field = useRef(null);
  const cancelled = useRef(false);

  // The title the source answered with (or the one put back after a refusal) replaces what was typed.
  useEffect(() => setDraft(title), [title]);
  // One line to start, as many as the text needs.
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [draft]);

  if (!editable) return <h1 className={heading} style={{ overflowWrap: 'anywhere' }}>{title}</h1>;

  function finish() {
    if (cancelled.current) { cancelled.current = false; setDraft(title); return; }
    const next = cleanTitle(draft);
    if (!next || next === title) { setDraft(title); return; }
    setDraft(next);
    onSave(next);
  }

  function keyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); }
    if (event.key === 'Escape') { cancelled.current = true; event.currentTarget.blur(); }
  }

  return (
    <h1 className={heading}>
      <textarea ref={field} rows={1} value={draft} aria-label="Title" title="Click to rename" spellCheck
        onChange={(event) => setDraft(event.target.value)} onBlur={finish} onKeyDown={keyDown}
        className={`${heading} -mx-2 block w-[calc(100%+1rem)] cursor-text resize-none overflow-hidden rounded-md border-0 bg-transparent px-2 py-0.5 -my-0.5 font-[inherit] text-foreground outline-none transition-colors hover:bg-muted/60 focus:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50`}
        style={{ overflowWrap: 'anywhere' }} />
    </h1>
  );
}
