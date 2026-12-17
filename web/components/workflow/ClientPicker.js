'use client';

import RichSelect, { ColorDot } from '../RichSelect.js';

/** Choose a client: its name with its color, as the other forms do. `value` is the client's slug. */
export default function ClientPicker({ clients, value, onChange, placeholder = 'Choose a client…', disabled = false, 'aria-label': ariaLabel = 'Client' }) {
  return (
    <RichSelect aria-label={ariaLabel} value={value} onValueChange={onChange} placeholder={placeholder} disabled={disabled}
      options={clients.map((item) => ({ value: item.slug, label: item.name, icon: <ColorDot color={item.color} />, description: item.status === 'paused' ? 'Paused' : undefined }))} />
  );
}
