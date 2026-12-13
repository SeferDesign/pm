import Link from 'next/link';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { plural, today } from '../../lib/format.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import CopyButton from '../../components/CopyButton.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { ColorDot } from '../../components/RichSelect.js';
import TaskList from '../../components/TaskList.js';
import { cn } from '../../lib/utils.js';

export const metadata = { title: 'Weekly Review' };

const ranges = [[7, 'Last 7 days'], [14, 'Last 14 days'], [30, 'Last 30 days']];
const sections = [['finished', 'Done'], ['slipped', 'Slipped'], ['active', 'In progress'], ['waiting', 'Waiting'], ['upcoming', 'Coming up']];

function Stat({ label, value, danger = false }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <div className={cn('stat-value', danger && value > 0 && 'text-danger')}>{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

export default async function ReviewPage({ searchParams }) {
  const params = await searchParams;
  const days = ranges.some(([value]) => String(value) === params.days) ? Number(params.days) : 7;
  const [{ data, error }, links] = await Promise.all([getApiData(`/review${query({ days, today: today() })}`), getLinks()]);
  if (error) return <Notice>{error}</Notice>;

  return (
    <>
      <PageHeading title="Weekly Review" description={`Every client's week in one place: what got done, what slipped, what is under way and what is coming up. ${plural(data.clients.length, 'client')} with something to show.`}>
        <CopyButton text={data.markdown} label="Copy as markdown" />
      </PageHeading>
      <nav aria-label="Range" className="flex flex-wrap gap-2 text-sm">
        {ranges.map(([value, label]) => (
          <Link key={value} href={value === 7 ? '/review' : `/review?days=${value}`} aria-current={value === days ? 'page' : undefined}
            className={cn('rounded-md border border-border px-2.5 py-1', value === days ? 'bg-muted font-medium' : 'text-muted-foreground hover:text-foreground')}>{label}</Link>
        ))}
      </nav>
      <div className="stat-grid">
        <Stat label="Done" value={data.totals.finished} />
        <Stat label="Slipped" value={data.totals.slipped} danger />
        <Stat label="In progress" value={data.totals.active} />
        <Stat label="Waiting" value={data.totals.waiting ?? 0} />
        <Stat label="Coming up" value={data.totals.upcoming} />
      </div>
      {data.clients.length ? data.clients.map((client) => (
        <section key={client.slug} className="grid gap-4">
          <div className="section-heading">
            <h2 className="flex items-center gap-2"><ColorDot color={client.color} /><Link href={`/clients/${client.slug}`} className="hover:underline">{client.name}</Link></h2>
          </div>
          {sections.filter(([key]) => client[key]?.length).map(([key, title]) => (
            <CollapsibleSection key={key} id={`review.${client.slug}.${key}`} level="h3" title={title} note={client[key].length}
              titleClassName={key === 'slipped' ? 'text-danger' : 'text-muted-foreground'}>
              <TaskList tasks={client[key]} links={links} showClient={false} />
            </CollapsibleSection>
          ))}
        </section>
      )) : <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Nothing finished, late, under way or coming up in this time. Sync, or look further back.</p>}
      <p className="text-xs text-muted-foreground">Done counts tasks you finished through pm or that were completed since pm started watching; tasks that just left your list are not counted. Slipped is anything planned or due before today that is still open.</p>
    </>
  );
}
