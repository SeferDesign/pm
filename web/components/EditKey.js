'use client';

import { useEffect } from 'react';

/** ⌘E opens `href`, the page's Edit. */
export default function EditKey({ href }) {
  useEffect(() => {
    const onKey = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key !== 'e' || event.defaultPrevented) return;
      if (event.target.closest?.('input, textarea, [contenteditable="true"], [role="dialog"]')) return;
      event.preventDefault();
      // A full load, so the tab named in the address is the one shown.
      window.location.assign(href);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [href]);
  return null;
}
