'use client';

import { useId, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { Input } from '@seferdesign/ui';

/**
 * A text input with a searchable list of suggestions, loaded the first time it gets focus. Typing still works for
 * anything the list doesn't have. `load(refresh)` returns { items, problems }.
 */
export default function Combobox({ value, onValueChange, load, matches, itemKey, renderItem, onSelect, placeholder, limit = 50, id }) {
  const generatedId = useId();
  const listId = `${id || generatedId}-list`;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ items: null, problems: [], loading: false, error: null });
  const [active, setActive] = useState(0);
  const closing = useRef(null);

  async function fetchItems(refresh = false) {
    setState((previous) => ({ ...previous, loading: true, error: null }));
    try {
      const { items, problems = [] } = await load(refresh);
      setState({ items, problems, loading: false, error: null });
    } catch (error) {
      setState((previous) => ({ ...previous, loading: false, error: error.message }));
    }
  }

  const shown = (state.items || []).filter((item) => matches(item, value.trim().toLowerCase())).slice(0, limit);

  function choose(item) {
    onSelect(item);
    setOpen(false);
  }

  function onKeyDown(event) {
    if (!open && event.key === 'ArrowDown') {
      setOpen(true);
      return;
    }
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, shown.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && shown[active]) {
      event.preventDefault();
      choose(shown[active]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        onChange={(event) => { onValueChange(event.target.value); setActive(0); setOpen(true); }}
        onFocus={() => { clearTimeout(closing.current); setOpen(true); if (!state.items && !state.loading) fetchItems(); }}
        onBlur={() => { closing.current = setTimeout(() => setOpen(false), 120); }}
        onKeyDown={onKeyDown}
      />
      {open ? (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md">
          <ul id={listId} role="listbox" className="max-h-72 overflow-auto py-1 text-sm">
            {state.loading ? <li className="flex items-center gap-2 px-3 py-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading…</li> : null}
            {state.error ? <li className="px-3 py-2 text-danger">{state.error}</li> : null}
            {!state.loading && state.items && !shown.length ? <li className="px-3 py-2 text-muted-foreground">No matches. You can still type it in.</li> : null}
            {shown.map((item, index) => (
              <li key={itemKey(item)} role="option" aria-selected={index === active}
                className={cn('cursor-pointer px-3 py-1.5', index === active && 'bg-accent text-accent-foreground')}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => { event.preventDefault(); choose(item); }}>
                {renderItem(item)}
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
            <span className="truncate">{state.problems.length ? `Could not read ${state.problems.join('; ')}` : state.items ? `${state.items.length} found` : ''}</span>
            <button type="button" className="inline-flex shrink-0 items-center gap-1 hover:text-foreground" onMouseDown={(event) => { event.preventDefault(); fetchItems(true); }}>
              <RefreshCw className="size-3" aria-hidden="true" /> Refresh
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
