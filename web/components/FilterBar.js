import Link from 'next/link';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

/**
 * The filter bar every list page shares (SDC-281): a GET form that keeps its choices in the address, so a filtered page can be linked to and
 * reloaded. Left to right: `start` (the Select button of a task list), the search box, the filters (`FilterSelect`s, each only its icon until
 * something is chosen, and checkboxes), `end` (a control that acts at once instead of filtering, such as Needs Me's email menu), the submit
 * button and, while `active`, Clear. On a phone the filters wrap, two to a row.
 *
 * `search` is `{ name, defaultValue, placeholder }` for the box (omit for none). `action` is the page's own path, which Clear returns to
 * (`clear` when that differs). `formKey` changes with the page's current filters, so the form starts again from them.
 */
export default function FilterBar({ action, clear = action, search, start, end, active = false, submit = 'Filter', formKey, children }) {
  return (
    <form key={formKey} className="filter-row items-start justify-between" action={action}>
      {start}
      <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-4 gap-y-3 sm:flex-1 sm:basis-0 sm:justify-end">
        {search ? <Input name={search.name} defaultValue={search.defaultValue || ''} placeholder={search.placeholder || 'Search…'} className={search.className || 'w-full sm:w-56'} aria-label={search.label || 'Search'} /> : null}
        {children}
        {end}
        <Button type="submit" variant="outline" size="sm">{submit}</Button>
        {active ? <Link href={clear} className="text-sm text-muted-foreground hover:underline">Clear</Link> : null}
      </div>
    </form>
  );
}
