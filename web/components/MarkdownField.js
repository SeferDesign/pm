'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { cn } from '../lib/utils.js';
import MarkdownPreview from './MarkdownPreview.js';
import MarkdownEditor from './LazyMarkdownEditor.js';

/**
 * The eye that switches a Markdown field between writing and its preview, the same everywhere one is written (a task's description,
 * a comment, a note). It is lit while the preview shows. Where it sits is up to the screen: over the field's corner, beside a form's other
 * options, or at the top of a note.
 */
export function PreviewToggle({ preview, onChange, what = 'the description', className = '' }) {
  return (
    <button type="button" aria-pressed={preview} aria-label={`Preview ${what}`} title={preview ? 'Back to writing' : `Preview ${what}`} onClick={() => onChange(!preview)}
      className={cn('inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border text-xs text-muted-foreground', 'w-7', 'transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        preview ? 'border-primary/45 bg-primary/10 text-primary' : 'border-border', className)}>
      <Eye className="size-3.5" aria-hidden="true" />
    </button>
  );
}

/**
 * The Markdown editor as a form field: the same editor the notes use, full width, in a box that looks like the other inputs, with an eye
 * in its corner that previews the text. `value` is the text, `onChange(text)` on every edit; give it a new `key` to load other text (the
 * editor owns its text between renders). `onSubmit` is ⌘↩ (Ctrl+Enter elsewhere) in the box; give it when the field first shows. `compact` drops the box, for a field that sits in a form with no other borders (the New task
 * dialog). `links` lets "@" link to things in pm: only for text that stays in pm. A form that puts the eye among its own options passes `preview` (and gets no eye of its own).
 */
export default function MarkdownField({ value, onChange, ariaLabel, placeholder = 'Start writing…', minHeight = '12rem', className = '', compact = false, preview: controlled, onSubmit, autoFocus = false, links = false }) {
  const [own, setOwn] = useState(false);
  const preview = controlled ?? own;
  return (
    <div className={cn('relative grid', className)}>
      <div className={cn('rounded-md border border-input bg-background px-3 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50', compact && 'border-transparent bg-transparent px-0 shadow-none focus-within:border-transparent focus-within:ring-0', controlled === undefined && 'pr-10', preview ? 'hidden' : '')} style={{ minHeight }}>
        <MarkdownEditor value={value} onChange={onChange} ariaLabel={ariaLabel} placeholder={placeholder} minHeight={minHeight} onSaveClose={onSubmit} autoFocus={autoFocus} links={links} />
      </div>
      {preview ? (
        <div className={cn('rounded-md border border-border bg-card px-3 py-3', compact && 'border-transparent bg-transparent px-0', controlled === undefined && 'pr-10')} style={{ minHeight }}>
          <MarkdownPreview value={value} />
        </div>
      ) : null}
      {controlled === undefined ? <PreviewToggle preview={preview} onChange={setOwn} what={ariaLabel ? `the ${ariaLabel.toLowerCase()}` : 'the text'} className="absolute right-1.5 top-1.5" /> : null}
    </div>
  );
}
