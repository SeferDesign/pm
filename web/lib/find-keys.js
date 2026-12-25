'use client';

/** ⌘F goes to the page's search field; in it, Esc clears it and goes back to the list, and ↓ moves into the results. */
import { useEffect } from 'react';

const field = () => document.querySelector('#content input[name="q"], #content input[type="search"]');
const firstRow = () => [...document.querySelectorAll('#content [data-list-row]')].find((row) => row.getClientRects().length);

export function useFindKeys() {
  useEffect(() => {
    const onKey = (event) => {
      const search = field();
      if (!search || event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === 'f') {
        if (document.querySelector('[role="dialog"]')) return;
        event.preventDefault();
        search.focus();
        search.select();
        return;
      }
      if (event.target !== search) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        const had = new URLSearchParams(window.location.search).has('q');
        // Set through the input's own setter, so React hears of it.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, '');
        search.dispatchEvent(new Event('input', { bubbles: true }));
        search.blur();
        if (had) search.form?.requestSubmit();
        else firstRow()?.focus();
      } else if (event.key === 'Enter' && new URLSearchParams(window.location.search).get('q') === search.value && search.value) {
        // Already searched for this: Return opens the top result.
        const open = firstRow()?.querySelector('[data-list-open]');
        if (!open) return;
        event.preventDefault();
        open.click();
      } else if (event.key === 'ArrowDown') {
        const row = firstRow();
        if (!row) return;
        event.preventDefault();
        row.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
