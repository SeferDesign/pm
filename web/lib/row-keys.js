import { useEffect, useRef } from 'react';

/** A row's own keys (Space, ⌫, a letter), heard on the element `ref` is on, beside the list's ↑, ↓ and Return (useListKeys). */
export function useRowKeys(ref, onKey) {
  const latest = useRef(onKey);
  latest.current = onKey;
  useEffect(() => {
    const element = ref.current;
    const listen = (event) => latest.current(event);
    element?.addEventListener('keydown', listen);
    return () => element?.removeEventListener('keydown', listen);
  });
}
