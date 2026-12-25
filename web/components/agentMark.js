import { Bot, GitPullRequest, LoaderCircle, MessageSquare, MessageSquareWarning, SquareTerminal } from 'lucide-react';
import { shortAgo } from '../lib/agent-runs.js';

// What the agent is doing on a task, as a mark that is quiet in a list: its shape and colour differ, and its name is its tooltip and label.
// An agent that waits on you (a question or approval pending, or idle until you reply) is a badge with its name beside the icon: it is
// the one state that asks something of you.
const agentMarks = {
  needs_you: { Icon: MessageSquareWarning, color: 'text-warning', text: 'Agent needs you', badge: true },
  working: { Icon: LoaderCircle, color: 'text-info', text: 'Agent working' },
  idle: { Icon: Bot, color: 'text-info', text: 'Agent idle', badge: true, hint: 'waiting for your reply' }
};

/**
 * The mark for a task's agent. What pm found behind T3's status refines it: a working thread that waits on a command it started says
 * so (it is not waiting on you), an idle one whose turn ended on a question is a warning, and an idle one says for how long.
 */
export function agentMarkOf(task, now = Date.now()) {
  const base = agentMarks[task.thread_status];
  if (!base) return null;
  if (task.thread_status === 'working' && task.thread_reason === 'process') return { ...base, Icon: SquareTerminal, text: 'Agent waiting on a process', badge: true, hint: 'a command it started is still running' };
  if (task.thread_status === 'working' && task.thread_reason === 'watch') return { ...base, Icon: GitPullRequest, text: 'Agent watching its pull request', badge: true, hint: 'waiting for its checks and reviews' };
  if (task.thread_status !== 'idle') return base;
  const asked = task.thread_reason === 'question';
  const since = shortAgo(task.thread_since, now);
  const text = asked ? 'Agent asked you' : base.text;
  return { ...base, Icon: asked ? MessageSquare : base.Icon, color: asked ? 'text-warning' : base.color, text, hint: [asked ? 'its last message ends on a question' : base.hint, since && since !== 'now' ? `for ${since}` : null].filter(Boolean).join(', ') || undefined };
}
