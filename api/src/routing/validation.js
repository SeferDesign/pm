export function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
