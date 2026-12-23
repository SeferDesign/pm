'use client';

import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { RichSelect } from '@seferdesign/ui';

/**
 * Picks one thing from what the connected accounts can see, searched and loaded the first time it opens. `load(refresh)` returns
 * { items, problems }, `itemKey(item)` names an item and `toOption(item)` is its row, or null to leave it out. With `onCreate`, what is
 * typed can be added for anything the list doesn't have.
 */
export default function SourcePicker({ load, itemKey, toOption, onSelect, onCreate, placeholder, id, 'aria-label': ariaLabel }) {
  const [state, setState] = useState({ items: null, problems: [], loading: false, error: null });

  async function fetchItems(refresh = false) {
    setState((previous) => ({ ...previous, loading: true, error: null }));
    try {
      const { items, problems = [] } = await load(refresh);
      setState({ items, problems, loading: false, error: null });
    } catch (error) {
      setState((previous) => ({ ...previous, loading: false, error: error.message }));
    }
  }

  const items = state.items || [];
  const options = items.flatMap((item) => {
    const option = toOption(item);
    return option ? [{ ...option, value: itemKey(item) }] : [];
  });
  const status = state.error
    || (state.problems.length ? `Could not read ${state.problems.join('; ')}` : state.items ? `${state.items.length} found` : '');

  return (
    <RichSelect id={id} aria-label={ariaLabel} searchable value="" options={options} placeholder={placeholder} searchPlaceholder={placeholder}
      loading={state.loading} onCreate={onCreate}
      onOpenChange={(open) => { if (open && !state.items && !state.loading) fetchItems(); }}
      onValueChange={(value) => onSelect(items.find((item) => itemKey(item) === value))}
      footer={(
        <div className="flex items-center justify-between gap-2">
          <span className={state.error ? 'truncate text-danger' : 'truncate'}>{status}</span>
          <button type="button" className="inline-flex shrink-0 items-center gap-1 hover:text-foreground" onClick={() => fetchItems(true)}>
            <RefreshCw className="size-3" aria-hidden="true" /> Refresh
          </button>
        </div>
      )} />
  );
}
