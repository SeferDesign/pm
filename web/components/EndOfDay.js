import Link from 'next/link';
import { getApiData, getLinks } from '../lib/api.js';
import { dayLabel } from '../lib/plan.js';
import CollapsibleSection from './CollapsibleSection.js';
import CopyButton from './CopyButton.js';
import { TonightQueue } from './Overnight.js';
import WrapupCarry from './WrapupCarry.js';

/**
 * Ending the day, on Today (SDC-281; it was a page of its own): what was finished, and what is still open to carry to the next working
 * day. Folded until you open it. It reads the day's wrap-up (`GET /wrapup`) and says nothing if that cannot be read.
 */
export default async function EndOfDay() {
  const [{ data }, links] = await Promise.all([getApiData('/wrapup'), getLinks()]);
  if (!data) return null;
  return (
    <div id="end-of-day" className="scroll-mt-4">
      <CollapsibleSection id="today.endofday" title="End of day" defaultCollapsed>
        <div className="grid gap-4">
          <section className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-medium text-muted-foreground">Done</h3>
              <div className="ml-auto"><CopyButton text={data.markdown} label="Copy as markdown" /></div>
            </div>
            {data.done.length ? (
              <ul className="grid gap-1 text-sm">
                {data.done.map((task) => (
                  <li key={task.id}><Link href={`/tasks/${task.id}`} className="hover:underline">{task.title}</Link> <span className="text-muted-foreground">{[task.client_name, task.project_name].filter(Boolean).join(' / ')}</span></li>
                ))}
              </ul>
            ) : <p className="rounded-lg border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">Nothing finished today yet.</p>}
          </section>
          <TonightQueue candidates={data.unfinished.filter((task) => task.project_repos?.length && task.kind !== 'pr')} />
          <WrapupCarry tasks={data.unfinished} links={links} nextDay={data.next_day} nextDayLabel={dayLabel(data.next_day)} nextPlan={data.next_plan} />
        </div>
      </CollapsibleSection>
    </div>
  );
}
