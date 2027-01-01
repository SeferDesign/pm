import { Bot, GitBranch, GitFork } from 'lucide-react';
import { appLink, timeAgo } from '../lib/format.js';
import { shortAgo, threadStatus, workLeftOf } from '../lib/agent-runs.js';
import WorkLeftBadge from './WorkLeftBadge.js';
import { Button } from '@seferdesign/ui';
import { DisconnectThreadButton } from './ConnectThread.js';
import ThreadLastMessage from './ThreadLastMessage.js';
import ThreadMessage from './ThreadMessage.js';
import ThreadSkillMenu from './ThreadSkillMenu.js';
import TaskBackgroundRuns from './TaskBackgroundRuns.js';
import { TonightStatus } from './Overnight.js';

const statusColor = { info: 'text-info', warning: 'text-warning' };

/** "Idle for 15m", "Done 12 minutes ago": where a thread stands and since when. */
function standingText(thread) {
  const status = threadStatus(thread.status, thread.reason);
  if (thread.status === 'settled') return { ...status, text: `${status.text}${thread.status_since ? ` ${timeAgo(thread.status_since)}` : ''}` };
  const since = shortAgo(thread.status_since);
  return { ...status, text: `${status.text}${since && since !== 'now' ? ` for ${since}` : ''}` };
}

/**
 * The agents working on a task, one line each: the thread's standing, and by name what you can do with it (read its last message, send one,
 * run a skill, open it in T3 Code, disconnect one you connected). pm follows threads in T3 Code only. Starting an agent and connecting a
 * thread are the button in the page's header. A thread spawned off another is listed too, saying so. The AI's research and design runs,
 * which have no thread, are lines above them (`TaskBackgroundRuns`).
 */
export default function TaskThreads({ task }) {
  const threads = task.thread_states || [];
  const runs = task.background_runs || [];
  if (!threads.length && !runs.length) return <TonightStatus task={task} />;
  const quiet = 'h-7 px-2 font-normal text-muted-foreground';
  return (
    <section className="grid gap-2" data-testid="task-threads">
      <h2 className="text-sm font-medium">Agents</h2>
      <TonightStatus task={task} />
      <ul className="grid gap-1">
          <TaskBackgroundRuns taskId={task.id} initial={runs} />
          {threads.map((thread) => {
            const status = standingText(thread);
            const open = thread.link ? appLink(thread.link) : null;
            const left = workLeftOf({ dirty: thread.work_dirty, unpushed: thread.work_unpushed });
            // The thread it was spawned off, by its title (the task's own, for the one pm started).
            const parent = thread.parent_thread_id ? threads.find((other) => other.thread_id === thread.parent_thread_id) : null;
            const live = thread.thread_id && thread.status !== 'settled';
            return (
              <li key={thread.id} className="flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
                <Bot className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 truncate" title={thread.title || undefined}>{threads.length > 1 ? thread.title || 'Agent thread' : 'Code'}</span>
                  <span className={statusColor[status.variant] || 'text-muted-foreground'} title={thread.checked_at ? `Checked ${timeAgo(thread.checked_at)}` : undefined} suppressHydrationWarning>{status.text}</span>
                  {thread.parent_thread_id ? <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="Spawned off another thread on this task"><GitFork className="size-3.5" aria-hidden="true" />Spawned{parent?.title ? ` from ${parent.title}` : ' off another thread'}</span> : null}
                  {thread.adopted ? <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="Found by its branch name. Disconnect if it’s wrong"><GitBranch className="size-3.5" aria-hidden="true" />Found by its branch</span> : null}
                  {left ? <WorkLeftBadge left={left} /> : null}
                </span>
                <span className="flex flex-wrap items-center gap-0.5 max-sm:w-full max-sm:pl-4.5">
                  {thread.thread_id ? <ThreadLastMessage taskId={task.id} threadId={thread.thread_id} label={thread.title} link={thread.link || null} className={quiet} text="Last reply" /> : null}
                  {/* A thread that is done takes no more messages; start a new agent instead. */}
                  {live ? <ThreadMessage taskId={task.id} threadId={thread.thread_id} label={thread.title} className={quiet} text="Message" /> : null}
                  {live ? <ThreadSkillMenu taskId={task.id} threadId={thread.thread_id} className={quiet} text="Skill" /> : null}
                  {thread.manual ? <DisconnectThreadButton taskId={task.id} id={thread.id} /> : null}
                  {open ? <Button asChild variant="ghost" size="sm" className={quiet}><a href={open}>Open in T3 Code</a></Button> : null}
                </span>
              </li>
            );
          })}
      </ul>
    </section>
  );
}
