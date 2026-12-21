import Link from 'next/link';
import { getApiData, getLinks, requestLocale } from '../../lib/api.js';
import { asleep, byWaking, durationText, plural, sourceLabels, timeAgo, today } from '../../lib/format.js';
import { clock, dayLabel } from '../../lib/plan.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import Notice from '../../components/Notice.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import TaskList from '../../components/TaskList.js';
import ProjectCard from '../../components/ProjectCard.js';

export const metadata = { title: 'In Progress' };

export default async function OverviewPage() {
  const [{ data, error }, links, todaysPlans, locale] = await Promise.all([getApiData('/overview'), getLinks(), getApiData(`/plans?date=${today()}&kind=day`), requestLocale()]);
  if (error) return <Notice>{error}</Notice>;
  const planned = todaysPlans.data?.filter((plan) => plan.status !== 'discarded').sort((a, b) => b.id - a.id)[0];
  const todaysPlan = planned ? (await getApiData(`/plans/${planned.id}`)).data : null;
  const { projects, sync, agent } = data;
  // Snoozed tasks that are still asleep sit in a group of their own, the soonest to wake first, rather than among the work in progress.
  const sleeping = [...new Map([...data.focus, ...data.active].filter((task) => asleep(task)).map((task) => [task.id, task])).values()].sort(byWaking);
  const focus = data.focus.filter((task) => !asleep(task));
  const active = data.active.filter((task) => !asleep(task));
  const lastSync = sync.map((run) => run.finished_at).filter(Boolean).sort().at(-1);
  const failing = sync.filter((run) => !run.ok && run.finished_at);

  return (
    <>
      <PageHeading title="In Progress" description={`Everything you're working on across clients. Last synced ${timeAgo(lastSync)}.`}>
        <NewTaskDialog />
      </PageHeading>
      {failing.length ? (
        <Notice title="Some sources did not sync">
          {failing.map((run) => `${sourceLabels[run.source] || run.source}: ${run.message}`).join(' ')} <Link href="/connections/sources" className="underline">See Sources</Link>
        </Notice>
      ) : null}
      {!agent.online ? (
        <p className="text-sm text-muted-foreground">pm agent is not running, so launches will wait. Run <code>pm agent install</code> on your Mac.</p>
      ) : null}
      {todaysPlan && todaysPlan.status !== 'drafting' ? (
        <section className="grid gap-2 rounded-lg border border-border bg-card px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-medium">{todaysPlan.status === 'locked' ? 'Today is planned' : 'Today\u2019s plan is waiting for you'}</h2>
            <span className="text-xs text-muted-foreground">{durationText(todaysPlan.blocks.reduce((sum, block) => sum + block.minutes, 0))} across {plural(todaysPlan.blocks.length, 'block')}</span>
            <Link href="/plan" className="ml-auto text-sm underline-offset-4 hover:underline">{todaysPlan.status === 'locked' ? 'Open' : 'Review and book'}</Link>
          </div>
          <ul className="grid gap-0.5 text-sm text-muted-foreground">
            {todaysPlan.blocks.slice(0, 4).map((block) => <li key={block.id}><span className="tabular-nums">{clock(block.start_local, locale)}</span> {block.title}</li>)}
          </ul>
        </section>
      ) : !planned ? (
        <p className="text-sm"><Link href="/plan" className="font-medium underline-offset-4 hover:underline">Plan {dayLabel(today())}</Link> from your calendar and tasks.</p>
      ) : null}
      {data.agents?.length ? (
        <CollapsibleSection id="in-progress.agents" title="Agents" note="Threads pm started that are working or waiting for you.">
          <TaskList tasks={[...data.agents].sort((left, right) => Number(right.thread_status === 'needs_you') - Number(left.thread_status === 'needs_you'))} links={links} />
        </CollapsibleSection>
      ) : null}

      <CollapsibleSection id="in-progress.focus" title="Focus" note="Focus a task to pin it here.">
        <TaskList tasks={focus} links={links} empty="No focus tasks. Focus the ones you want in front of you." />
      </CollapsibleSection>

      <CollapsibleSection id="in-progress.active" title="In progress" note="Open pull requests, and tasks in pm, ClickUp, Linear and Jira in a working status.">
        <TaskList tasks={active.filter((task) => !task.focus)} links={links} empty="Nothing in progress." />
      </CollapsibleSection>

      {sleeping.length ? (
        <CollapsibleSection id="in-progress.sleeping" title="Sleeping" note="Snoozed until a later day, the soonest to wake first.">
          <TaskList tasks={sleeping} links={links} />
        </CollapsibleSection>
      ) : null}

      <CollapsibleSection id="in-progress.projects" title="Active projects" note={<>{projects.length ? `${projects.length} · ` : ''}<Link href="/projects/new" className="underline-offset-4 hover:underline">Add a project</Link></>} defaultCollapsed>
        {projects.length ? (
          <div className="project-grid">{projects.map((project) => <ProjectCard key={project.id} project={project} links={links} />)}</div>
        ) : (
          <p className="text-sm text-muted-foreground">No projects yet.</p>
        )}
      </CollapsibleSection>
    </>
  );
}
