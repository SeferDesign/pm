'use client';

import { apiFetch } from '../lib/client-api.js';
import SourcePicker from './SourcePicker.js';
import { Chip } from '@seferdesign/ui';

/**
 * Ties a client to one thing at a source (a ClickUp workspace): the tied one with a × to untie it,
 * and a search over what the connected accounts can see. `endpoint` answers `{ [listKey]: [{ id, name, url?, ... }], problems }`.
 */
export default function TieField({ label, placeholder, help, endpoint, listKey, value, onChange, describe }) {
  return (
    <div className="form-field form-field-wide">
      <span className="form-label">{label}</span>
      {value ? (
        <p className="flex min-w-0">
          <Chip removeLabel={`Untie ${label}`} onRemove={() => onChange(null)}>{value.name || value.id}</Chip>
        </p>
      ) : null}
      <SourcePicker
        aria-label={label}
        placeholder={placeholder}
        load={async (refresh) => {
          const found = await apiFetch(`${endpoint}${refresh ? '?refresh=true' : ''}`);
          return { items: found[listKey], problems: found.problems };
        }}
        itemKey={(item) => item.id}
        toOption={(item) => (item.id === value?.id ? null : {
          label: item.name,
          description: describe?.(item)
        })}
        onSelect={(item) => onChange({ id: item.id, name: item.name, url: item.url ?? null, ...(item.color && { color: item.color }) })}
      />
      <span className="form-help">{help}</span>
    </div>
  );
}
