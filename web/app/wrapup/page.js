import Link from 'next/link';
import { getApiData, getLinks } from '../../lib/api.js';
import { dayLabel } from '../../lib/plan.js';
import { plural } from '../../lib/format.js';
import CopyButton from '../../components/CopyButton.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import WrapupCarry from '../../components/WrapupCarry.js';

export const metadata = { title: 'End of Day' };

export default async function WrapupPage() {
  const [{ data, error }, links] = await Promise.all([getApiData('/wrapup'), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="End of Day" description={`${dayLabel(data.day)}: ${plural(data.done.length, 'task')} done, ${data.unfinished.length} still open. Carry what is left to ${dayLabel(data.next_day)}.`}>
        <CopyButton text={data.markdown} label="Copy as markdown" />
      </PageHeading>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Done <span className="font-normal">{data.done.length}</span></h2>
        {data.done.length ? (
          <ul className="grid gap-1 text-sm">
            {data.done.map((task) => (
              <li key={task.id}><Link href={`/tasks/${task.id}`} className="hover:underline">{task.title}</Link> <span className="text-muted-foreground">{[task.client_name, task.project_name].filter(Boolean).join(' / ')}</span></li>
            ))}
          </ul>
        ) : <p className="rounded-lg border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">Nothing finished today yet.</p>}
      </section>
      <WrapupCarry tasks={data.unfinished} links={links} nextDay={data.next_day} nextDayLabel={dayLabel(data.next_day)} nextPlan={data.next_plan} />
    </>
  );
}
