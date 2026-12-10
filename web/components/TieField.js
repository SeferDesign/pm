'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import Combobox from './Combobox.js';

/**
 * Ties a client to one thing at a source (a Linear initiative, a ClickUp workspace): the tied one with a × to untie it,
 * and a search over what the connected accounts can see. `endpoint` answers `{ [listKey]: [{ id, name, url?, ... }], problems }`.
 */
export default function TieField({ label, placeholder, help, endpoint, listKey, value, onChange, describe }) {
  const [draft, setDraft] = useState('');
  return (
    <div className="form-field form-field-wide">
      <span className="form-label">{label}</span>
      {value ? (
        <p className="flex items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 py-0.5 pl-2 pr-1">
            {value.name || value.id}
            <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Untie ${label}`} onClick={() => onChange(null)}>
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </span>
        </p>
      ) : null}
      <Combobox
        value={draft}
        onValueChange={setDraft}
        placeholder={placeholder}
        load={async (refresh) => {
          const found = await apiFetch(`${endpoint}${refresh ? '?refresh=true' : ''}`);
          return { items: found[listKey], problems: found.problems };
        }}
        matches={(item, query) => item.id !== value?.id && (!query || item.name.toLowerCase().includes(query))}
        itemKey={(item) => item.id}
        renderItem={(item) => (
          <div className="min-w-0">
            <div className="truncate">{item.name}</div>
            {describe ? <div className="truncate text-xs text-muted-foreground">{describe(item)}</div> : null}
          </div>
        )}
        onSelect={(item) => { onChange({ id: item.id, name: item.name, url: item.url ?? null, ...(item.color && { color: item.color }) }); setDraft(''); }}
      />
      <span className="form-help">{help}</span>
    </div>
  );
}
