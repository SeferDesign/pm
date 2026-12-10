import Link from 'next/link';
import { getApiData, getLinks, requestLocale } from '../../lib/api.js';
import { plural, sourceLabels, timeAgo, today } from '../../lib/format.js';
import { clock, dayLabel, duration } from '../../lib/plan.js';
import Notice from '../../components/Notice.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import TaskList from '../../components/TaskList.js';
import ProjectCard from '../../components/ProjectCard.js';

export const metadata = { title: 'In Progress' };

function Stat({ label, value, href }) {
  return (
    <Link href={href} className="rounded-lg border border-border bg-card px-4 py-3 hover:bg-accent/50">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </Link>
  );
}

export default async function OverviewPage() {
  const [{ data, error }, links, todaysPlans, locale] = await Promise.all([getApiData('/overview'), getLinks(), getApiData(`/plans?date=${today()}&kind=day`), requestLocale()]);
  if (error) return <Notice>{error}</Notice>;
  const planned = todaysPlans.data?.filter((plan) => plan.status !== 'discarded').sort((a, b) => b.id - a.id)[0];
  const todaysPlan = planned ? (await getApiData(`/plans/${planned.id}`)).data : null;
  const { counts, projects, focus, active, sync, agent } = data;
  const lastSync = sync.map((run) => run.finished_at).filter(Boolean).sort().at(-1);
  const failing = sync.filter((run) => !run.ok && run.finished_at);

  return (
    <>
      <PageHeading title="In Progress" description={`Everything you're working on across clients. Last synced ${timeAgo(lastSync)}.`}>
        <NewTaskDialog />
      </PageHeading>
      {failing.length ? (
        <Notice title="Some sources did not sync">
          {failing.map((run) => `${sourceLabels[run.source] || run.source}: ${run.message}`).join(' ')} <Link href="/sources" className="underline">See Sources</Link>
        </Notice>
      ) : null}
      {!agent.online ? (
        <p className="text-sm text-muted-foreground">pm agent is not running, so launches will wait. Run <code>pm agent install</code> on your Mac.</p>
      ) : null}
      {data.changes?.unseen ? (
        <p className="text-sm"><Link href="/changes" className="font-medium underline-offset-4 hover:underline">{plural(data.changes.unseen, 'change')} since you last looked</Link> at GitHub, ClickUp or Linear.</p>
      ) : null}
      {todaysPlan && todaysPlan.status !== 'drafting' ? (
        <section className="grid gap-2 rounded-lg border border-border bg-card px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-medium">{todaysPlan.status === 'locked' ? 'Today is planned' : 'Today\u2019s plan is waiting for you'}</h2>
            <span className="text-xs text-muted-foreground">{duration(todaysPlan.blocks.reduce((sum, block) => sum + block.minutes, 0))} across {plural(todaysPlan.blocks.length, 'block')}</span>
            <Link href="/plan" className="ml-auto text-sm underline-offset-4 hover:underline">{todaysPlan.status === 'locked' ? 'Open' : 'Review and book'}</Link>
          </div>
          <ul className="grid gap-0.5 text-sm text-muted-foreground">
            {todaysPlan.blocks.slice(0, 4).map((block) => <li key={block.id}><span className="tabular-nums">{clock(block.start_local, locale)}</span> {block.title}</li>)}
          </ul>
        </section>
      ) : !planned ? (
        <p className="text-sm"><Link href="/plan" className="font-medium underline-offset-4 hover:underline">Plan {dayLabel(today())}</Link> from your calendar and tasks.</p>
      ) : null}
      <div className="stat-grid">
        <Stat label="Focus" value={counts.focus} href="/tasks?focus=true" />
        <Stat label="In progress" value={counts.active} href="/tasks?state=active" />
        <Stat label="Open tasks" value={counts.open} href="/tasks" />
        <Stat label="Active projects" value={projects.length} href="/projects" />
      </div>

      {data.agents?.length ? (
        <section className="grid gap-3">
          <div className="section-heading"><h2>Agents</h2><span className="section-note">Threads pm started that are working or waiting for you.</span></div>
          <TaskList tasks={[...data.agents].sort((left, right) => Number(right.thread_status === 'needs_you') - Number(left.thread_status === 'needs_you'))} links={links} />
        </section>
      ) : null}

      <section className="grid gap-3">
        <div className="section-heading"><h2>Focus</h2><span className="section-note">Star a task to pin it here.</span></div>
        <TaskList tasks={focus} links={links} empty="No focus tasks. Star the ones you want in front of you." />
      </section>

      <section className="grid gap-3">
        <div className="section-heading"><h2>In progress</h2><span className="section-note">Open pull requests, and ClickUp, Linear and Jira tasks in a working status.</span></div>
        <TaskList tasks={active.filter((task) => !task.focus)} links={links} empty="Nothing in progress." />
      </section>

      <section className="grid gap-3">
        <div className="section-heading"><h2>Active projects</h2><Link href="/projects/new" className="text-sm underline-offset-4 hover:underline">Add a project</Link></div>
        {projects.length ? (
          <div className="project-grid">{projects.map((project) => <ProjectCard key={project.id} project={project} links={links} />)}</div>
        ) : (
          <p className="text-sm text-muted-foreground">No projects yet. Add a project.</p>
        )}
      </section>
    </>
  );
}
