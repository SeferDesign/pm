'use client';

import { useState } from 'react';
import { Eye, PencilLine } from 'lucide-react';
import { cn } from '../lib/utils.js';
import Markdown from './LazyMarkdown.js';
import MarkdownEditor from './LazyMarkdownEditor.js';

/**
 * The Markdown editor as a form field: a Write / Preview switch over the same editor the notes use, full width, in a box
 * that looks like the other inputs. `value` is the text, `onChange(text)` on every edit; give it a new `key` to load other
 * text (the editor owns its text between renders). `compact` drops the box, for a field that sits in a form with no other borders
 * (the New task dialog): the editor is bare text and the Write / Preview switch is a small one under it, at the end.
 */
export default function MarkdownField({ value, onChange, ariaLabel, placeholder = 'Start writing…', minHeight = '12rem', className = '', compact = false }) {
  const [mode, setMode] = useState('write');
  const switcher = (
    <div className={cn('inline-flex w-fit rounded-md border border-border p-0.5', compact && 'justify-self-end border-transparent')} role="tablist" aria-label="View">
      {[['write', 'Write', PencilLine], ['preview', 'Preview', Eye]].map(([id, label, Icon]) => (
        <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)}
          className={cn('inline-flex items-center gap-1.5 rounded px-2.5 py-0.5 text-sm', compact && 'px-2 text-xs', mode === id ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          <Icon className="size-3.5" aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  );
  return (
    <div className={cn('grid gap-1.5', className)}>
      {compact ? null : switcher}
      <div className={cn('rounded-md border border-input bg-background px-3 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50', compact && 'border-transparent px-0 shadow-none focus-within:border-transparent focus-within:ring-0', mode === 'write' ? '' : 'hidden')} style={{ minHeight }}>
        <MarkdownEditor value={value} onChange={onChange} ariaLabel={ariaLabel} placeholder={placeholder} minHeight={minHeight} />
      </div>
      {mode === 'preview' ? (
        <div className={cn('rounded-md border border-border bg-card px-3 py-3', compact && 'border-transparent bg-transparent px-0')} style={{ minHeight }}>
          {value.trim() ? <Markdown>{value}</Markdown> : <p className="text-sm text-muted-foreground">Nothing written yet.</p>}
        </div>
      ) : null}
      {compact ? switcher : null}
    </div>
  );
}
