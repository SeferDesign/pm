'use client';

import { useEffect, useState } from 'react';
import { Check, Ban } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { normalizeHex, palette } from '../lib/colors.js';
import { Input } from './ui/input.js';

/**
 * Picks a color: a row of swatches, "none", any color from the system picker, or a hex code typed or pasted. `value` is
 * "#rrggbb" or "" for none; `onChange` gets the same. `fallback` is the color "none" falls back to (shown in the preview).
 */
export default function ColorPicker({ value, onChange, id, fallback = null, 'aria-label': ariaLabel = 'Color' }) {
  const current = normalizeHex(value);
  const [draft, setDraft] = useState(value || '');
  useEffect(() => setDraft(value || ''), [value]);
  const custom = current && !palette.some((color) => color.value === current);

  function type(text) {
    setDraft(text);
    if (!text.trim()) onChange('');
    else if (normalizeHex(text)) onChange(normalizeHex(text));
  }

  const swatch = 'relative grid size-7 shrink-0 place-items-center rounded-full border border-black/10 outline-none transition-transform hover:scale-110 focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:border-white/20';
  return (
    <div className="grid gap-2">
      <div role="radiogroup" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1.5">
        <button type="button" role="radio" aria-checked={!current} aria-label="No color" title="No color" onClick={() => onChange('')}
          className={cn(swatch, 'bg-background text-muted-foreground', !current && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')}>
          <Ban className="size-4" aria-hidden="true" />
        </button>
        {palette.map((color) => (
          <button key={color.value} type="button" role="radio" aria-checked={current === color.value} aria-label={color.name} title={color.name}
            onClick={() => onChange(color.value)} style={{ backgroundColor: color.value }}
            className={cn(swatch, current === color.value && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')}>
            {current === color.value ? <Check className="size-4 text-white drop-shadow" aria-hidden="true" /> : null}
          </button>
        ))}
        <label title="Any color" className={cn(swatch, 'cursor-pointer focus-within:ring-[3px] focus-within:ring-ring/50', custom && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')}
          style={{ background: custom ? current : 'conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #6366f1, #ec4899, #ef4444)' }}>
          <input type="color" aria-label="Choose any color" value={current || '#3a7bd5'} onChange={(event) => onChange(event.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
          {custom ? <Check className="size-4 text-white drop-shadow" aria-hidden="true" /> : null}
        </label>
      </div>
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="size-6 shrink-0 rounded-md border border-border" style={current || fallback ? { backgroundColor: current || fallback } : undefined} />
        <Input id={id} value={draft} onChange={(event) => type(event.target.value)} placeholder="#3a7bd5" spellCheck={false} aria-invalid={Boolean(draft.trim()) && !current}
          className="h-8 w-32 font-mono text-xs" />
        {draft.trim() && !current ? <span className="text-xs text-danger">Use a hex color like #3a7bd5</span> : null}
      </div>
    </div>
  );
}
