import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import QuickLinks from './QuickLinks.js';

/**
 * A client's or project's page: the way back and its actions on top, then its name and contents, with its facts and links beside them
 * (above them where the page is narrow). `facts` are `[label, value]`; ones without a value are left out.
 */
export default function DetailColumns({ back, actions, title, description, facts = [], links = [], children }) {
  const shown = facts.filter(([, value]) => value);
  return (
    <div className="@container grid gap-6">
      <div className="page-heading border-b border-border pb-3">
        <Link href={back.href} className="-ml-1 inline-flex items-center gap-1 self-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" aria-hidden="true" />{back.label}</Link>
        <div className="heading-actions max-w-full shrink!">{actions}</div>
      </div>
      <div className="grid gap-x-10 gap-y-5 @3xl:grid-cols-[minmax(0,1fr)_13.75rem] @3xl:grid-rows-[auto_1fr] @3xl:px-3">
        <div className="grid gap-1.5 @3xl:col-start-1">
          <h1 className="text-2xl font-semibold leading-tight">{title}</h1>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {shown.length || links.length ? (
          <aside aria-label="Details" className="grid content-start gap-4 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1">
            {shown.length ? (
              <dl className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 gap-y-2.5 text-[13px]">
                {shown.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd></div>)}
              </dl>
            ) : null}
            {links.length ? <div className={shown.length ? 'border-t border-border pt-3' : undefined}><QuickLinks items={links} list /></div> : null}
          </aside>
        ) : null}
        <div className="grid min-w-0 content-start gap-6 @3xl:col-start-1">{children}</div>
      </div>
    </div>
  );
}
