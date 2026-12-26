import Link from 'next/link';
import { EyeOff } from 'lucide-react';
import { PageHeading } from '@seferdesign/ui';
import { getApiData } from '../../../lib/api.js';
import { today } from '../../../lib/format.js';
import Notice from '../../../components/Notice.js';
import { ViewMenu } from '../../../components/ViewActions.js';

export const metadata = { title: 'Views' };

/** Every saved view of Tasks, the ones hidden from the sidebar too. */
export default async function ViewsPage() {
  const { data, error } = await getApiData(`/tasks/views?today=${today()}`);
  if (error) return <Notice>{error}</Notice>;
  // What is sent back to change one is the view alone.
  const views = data.map(({ count, ...view }) => view);
  return (
    <>
      <PageHeading title="Views" />
      {data.length ? (
        <ul className="task-list max-w-3xl">
          {data.map(({ count, ...view }) => (
            <li key={view.id} data-list-row tabIndex={-1} className="relative flex min-w-0 items-center gap-3 px-4 py-2 outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50">
              <Link href={`/tasks/views/${view.id}`} data-list-open className="min-w-0 truncate text-sm font-medium after:absolute after:inset-0">{view.name}</Link>
              {view.hide_when_empty ? <span className="text-muted-foreground" title="Hidden when empty"><EyeOff className="size-4" aria-hidden="true" /><span className="sr-only">Hidden when empty</span></span> : null}
              <span className="ml-auto flex items-center gap-3">
                {count === null ? null : <span className="text-sm tabular-nums text-muted-foreground">{count ? count : 'Empty'}</span>}
                <span className="relative z-10"><ViewMenu views={views} view={view} onPage={false} /></span>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No views yet. Filter <Link href="/tasks" className="underline underline-offset-4">Tasks</Link>, then Save view.</p>}
    </>
  );
}
