import { ExternalLink, GitBranch, GitFork } from 'lucide-react';
import { appLink, timeAgo } from '../lib/format.js';
import { shortAgo, threadStatus, workLeftOf } from '../lib/agent-runs.js';
import WorkLeftBadge from './WorkLeftBadge.js';
import { AppIcon, agentAppLabels } from './agentApps.js';
import { Badge, Button } from '@seferdesign/ui';
import { DisconnectThreadButton } from './ConnectThread.js';
import StartAgentButtons from './StartAgentButtons.js';
import ThreadLastMessage from './ThreadLastMessage.js';
import ThreadMessage from './ThreadMessage.js';
import ThreadSkillMenu from './ThreadSkillMenu.js';
import TaskBackgroundRuns from './TaskBackgroundRuns.js';
import { ScheduleProperties } from './ScheduleFields.js';
import DecisionRequest from './DecisionRequest.js';

/**
 * The agents working on a task, the second section of its page. pm follows threads in T3 Code only, so that is the app of every row. Each
 * row says which app, what the thread is doing, when pm last looked, and opens the thread; what the agent sent in its thread (screenshots,
 * links) is in the Artifacts section below. (Its pull requests are the section above.) The section is always there for an open task: it holds the
 * button that starts an agent (or opens the one already on the task), with a menu beside it for the rarer ones (another agent, connecting a
 * thread that already exists). A thread T3 spawned off one of them (a fork, or one an agent started from it) is listed too, saying which
 * it came from; its state and its pull request count for the task like the others'. The AI's research and design runs, which have no thread, are
 * rows above them (`TaskBackgroundRuns`): where each is, and what it is doing as it goes, since it says nothing else until it comments. What each agent can be told or shown (its last message, read on demand; a message to send; a skill to run) is an icon button on its row: they are small and quiet, since there can be several.
 */
export default function TaskThreads({ task }) {
  const threads = task.thread_states || [];
  const runs = task.background_runs || [];
  // A closed task with nothing to show has nothing to start either.
  if (task.state === 'done' && !threads.length && !runs.length) return null;
  const scheduling = task.state !== 'done' && task.kind !== 'pr';
  // Wide, the button is in the page's right column, so with no agent, run or schedule there is nothing to head.
  const empty = !threads.length && !runs.length && !(scheduling && (task.source === 'pm' || task.due_date || task.planned_for || task.schedule?.agent));
  return (
    <section className={`grid gap-2 ${empty ? 'lg:hidden' : ''}`} data-testid="task-threads">
      <div className="section-heading">
        <h2>Agents</h2>
        <div className="lg:hidden"><StartAgentButtons task={task} /></div>
      </div>
      {scheduling ? <ScheduleProperties task={task} only="agent" /> : null}
      {threads.length || runs.length ? (
        <ul className="task-list">
          <TaskBackgroundRuns taskId={task.id} initial={runs} />
          {threads.map((thread) => {
            const status = threadStatus(thread.status, thread.reason);
            const since = thread.status !== 'settled' ? shortAgo(thread.status_since) : '';
            const open = thread.link ? appLink(thread.link) : null;
            const left = workLeftOf({ dirty: thread.work_dirty, unpushed: thread.work_unpushed });
            // The thread it was spawned off, by its title (the task's own, for the one pm started).
            const parent = thread.parent_thread_id ? threads.find((other) => other.thread_id === thread.parent_thread_id) : null;
            return (
              <li key={thread.id} className="task-row sm:flex-col sm:items-stretch sm:gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="grid min-w-0 flex-1 gap-1">
                    <span className="task-title">{thread.title || 'Agent thread'}</span>
                    <div className="task-meta mt-0">
                      <span className="inline-flex items-center gap-1"><AppIcon app="t3" className="size-3.5" />{agentAppLabels.t3}</span>
                      {thread.parent_thread_id ? <span className="inline-flex items-center gap-1" title="Spawned off another thread on this task"><GitFork className="size-3.5" aria-hidden="true" />Spawned{parent?.title ? ` from ${parent.title}` : ' off another thread'}</span> : null}
                      {thread.adopted ? <span className="inline-flex items-center gap-1" title="Found by its branch name. Disconnect if it’s wrong"><GitBranch className="size-3.5" aria-hidden="true" />Found by its branch</span> : null}
                      <Badge variant={status.variant} className="px-1.5 py-0 text-[11px]">{status.text}</Badge>
                      {left ? <WorkLeftBadge left={left} /> : null}
                      {since && since !== 'now' ? <span title={`Checked ${timeAgo(thread.checked_at)}`}>for {since}</span> : null}
                    </div>
                  </div>
                  <div className="flex max-w-full shrink-0 flex-wrap items-center gap-0.5">
                    {/* What the agent said last, read on demand; a thread that is done can still be read. */}
                    {thread.thread_id ? <ThreadLastMessage taskId={task.id} threadId={thread.thread_id} label={thread.title} link={thread.link || null} /> : null}
                    {/* A thread that is done takes no more messages; start a new agent instead. */}
                    {thread.thread_id && thread.status !== 'settled' ? <ThreadMessage taskId={task.id} threadId={thread.thread_id} label={thread.title} /> : null}
                    {thread.thread_id && thread.status !== 'settled' ? <ThreadSkillMenu taskId={task.id} threadId={thread.thread_id} /> : null}
                    {thread.manual ? <DisconnectThreadButton taskId={task.id} id={thread.id} /> : null}
                    {open ? (
                      <Button asChild variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground">
                        <a href={open} title="Open the thread in T3 Code" aria-label="Open the thread in T3 Code"><ExternalLink aria-hidden="true" /></a>
                      </Button>
                    ) : null}
                  </div>
                </div>
                <DecisionRequest taskId={task.id} thread={thread} />
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
