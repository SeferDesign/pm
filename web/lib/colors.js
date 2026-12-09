// The colors offered for a client, and reading one typed or pasted by hand.
export const palette = [
  { name: 'Red', value: '#ef4444' }, { name: 'Orange', value: '#f97316' }, { name: 'Amber', value: '#f59e0b' }, { name: 'Yellow', value: '#eab308' },
  { name: 'Lime', value: '#84cc16' }, { name: 'Green', value: '#22c55e' }, { name: 'Teal', value: '#14b8a6' }, { name: 'Cyan', value: '#06b6d4' },
  { name: 'Sky', value: '#0ea5e9' }, { name: 'Blue', value: '#3b82f6' }, { name: 'Indigo', value: '#6366f1' }, { name: 'Violet', value: '#8b5cf6' },
  { name: 'Purple', value: '#a855f7' }, { name: 'Pink', value: '#ec4899' }, { name: 'Rose', value: '#f43f5e' }, { name: 'Slate', value: '#64748b' }
];

/** "#3a7bd5" from "3A7BD5", "#3a7bd5" or "#37d" (any case), or null when it is not a color. The API takes six digits with a #. */
export function normalizeHex(value) {
  const match = String(value ?? '').trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join('') : match[1];
  return `#${digits.toLowerCase()}`;
}
