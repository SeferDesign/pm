import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** A list whose rows each open a page of their own (Accounts, Sources). */
export function ConnectionList({ children, label }) {
  return <ul className="task-list max-w-3xl" aria-label={label}>{children}</ul>;
}

/** One row: a mark, a name with a quieter line under it, and what state it is in. */
export function ConnectionRow({ href, mark, title, detail, status, action, detailClass = 'text-muted-foreground', ...props }) {
  return (
    <li {...props} className="flex items-center">
      <Link href={href} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
        <span className="flex size-8 shrink-0 items-center justify-center">{mark}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{title}</span>
          {detail ? <span className={`block truncate text-xs ${detailClass}`}>{detail}</span> : null}
        </span>
        {status}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
      {action ? <span className="shrink-0 pr-4">{action}</span> : null}
    </li>
  );
}

/** The way back from one account's or source's page to its list. */
export function BackLink({ href, children }) {
  return (
    <Link href={href} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeft className="size-4" aria-hidden="true" />{children}
    </Link>
  );
}

/** A titled block of one account's or source's page. */
export function Panel({ title, note, action, children }) {
  return (
    <section className="grid gap-3 rounded-lg border border-border bg-card p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {note ? <p className="mt-0.5 text-muted-foreground">{note}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
