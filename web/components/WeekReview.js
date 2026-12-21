import Link from 'next/link';
import { plural } from '../lib/format.js';
import { cn } from '../lib/utils.js';
import CollapsibleSection from './CollapsibleSection.js';
import { ColorDot } from '@seferdesign/ui';
import TaskList from './TaskList.js';

// What each kind is called, and which kinds a week in each place has (`mode`): a week that is over says what was done and what was planned
// in it and is still open; the current week also what is under way, waiting and coming up. pm does not keep what was true back then.
const kinds = {
  past: [['finished', 'Done'], ['slipped', 'Not finished']],
  current: [['finished', 'Done'], ['slipped', 'Slipped'], ['active', 'In progress'], ['waiting', 'Waiting'], ['upcoming', 'Coming up']]
};

function Stat({ label, value, danger = false }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <div className={cn('stat-value', danger && value > 0 && 'text-danger')}>{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

/**
 * The look back at a week (SDC-281; it was the Weekly Review page): the totals, then each client's tasks by kind. `review` is the
 * answer of `GET /review?week=` and `mode` says where the week is (`past` or `current`).
 */
export default function WeekReview({ review, links, mode }) {
  const shown = kinds[mode] || kinds.current;
  return (
    <div className="grid gap-4">
      <div className="stat-grid">
        {shown.map(([key, label]) => <Stat key={key} label={label} value={review.totals[key] ?? 0} danger={key === 'slipped'} />)}
      </div>
      {review.clients.length ? review.clients.map((client) => (
        <section key={client.slug} className="grid gap-4">
          <div className="section-heading">
            <h2 className="flex items-center gap-2"><ColorDot color={client.color} /><Link href={`/clients/${client.slug}`} className="hover:underline">{client.name}</Link></h2>
          </div>
          {shown.filter(([key]) => client[key]?.length).map(([key, title]) => (
            <CollapsibleSection key={key} id={`review.${client.slug}.${key}`} level="h3" title={title} note={client[key].length}
              titleClassName={key === 'slipped' ? 'text-danger' : 'text-muted-foreground'}>
              <TaskList tasks={client[key]} links={links} showClient={false} />
            </CollapsibleSection>
          ))}
        </section>
      )) : <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{mode === 'past' ? 'Nothing was finished, and nothing planned or due in this week is still open.' : 'Nothing finished, late, under way or coming up yet.'}</p>}
      <p className="text-xs text-muted-foreground">
        Done counts tasks you finished through pm or that were completed since pm started watching; tasks that just left your list are not counted.
        {mode === 'past' ? ' Not finished is anything planned or due in this week that is still open now.' : ' Slipped is anything planned or due before today that is still open.'}
        {review.totals.finished ? ` ${plural(review.totals.finished, 'task')} done.` : ''}
      </p>
    </div>
  );
}
