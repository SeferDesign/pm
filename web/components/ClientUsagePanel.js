import Link from 'next/link';
import { Bot } from 'lucide-react';
import { getApiData } from '../lib/api.js';
import { costText, tokensText } from '../lib/format.js';

/** What agents used for a client over the last 90 days (an estimate: tokens at list prices), and the tasks they used it on. Nothing when there is none. */
export default async function ClientUsagePanel({ client }) {
  const { data } = await getApiData(`/clients/${encodeURIComponent(client.slug)}/usage?days=90`);
  if (!data?.totals?.total_tokens) return null;
  return (
    <section className="grid gap-2" data-testid="client-usage">
      <h2 className="flex items-center gap-2 text-[0.78125rem] font-semibold text-muted-foreground"><Bot className="size-4 text-muted-foreground" aria-hidden="true" />Agent usage</h2>
      <div className="grid gap-2 rounded-lg border border-border bg-card p-4">
        <p className="text-sm">
          <span className="text-2xl font-semibold tabular-nums">{costText(data.totals)}</span>
          <span className="text-muted-foreground" title={`${tokensText(data.totals.total_tokens)} tokens`}> estimated cost in the last 90 days</span>
        </p>
        {data.top_tasks?.length ? (
          <ul className="grid gap-1 text-sm">
            {data.top_tasks.slice(0, 5).map((task) => (
              <li key={task.task_id} className="flex items-baseline justify-between gap-3">
                <Link href={`/tasks/${task.task_id}`} className="min-w-0 truncate hover:underline">{task.title}</Link>
                <span className="shrink-0 tabular-nums text-muted-foreground">{costText(task)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <Link href="/usage" className="text-sm text-muted-foreground underline underline-offset-4">All usage</Link>
      </div>
    </section>
  );
}
