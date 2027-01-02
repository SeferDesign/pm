'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Archive, Check, CheckCheck, ChevronLeft, ChevronRight, CircleCheck, ExternalLink, FileText, PackageCheck, SkipForward, Bot, GitPullRequest, Hourglass, Mail, MessageSquare, Reply, Rocket, Trash2, UserRoundPlus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { decided, decisionQueue, skipped, wentBack } from '../lib/decision.js';
import { emailRecommendation, taskRecommendation } from '../lib/decision-recommendation.js';
import { appLink, canChangeStatus, formatDate, sourceLabels, taskDates, timeAgo, today } from '../lib/format.js';
import { launch } from '../lib/launch.js';
import { prFixes, standing } from '../lib/pullrequest.js';
import { addDays } from '../lib/schedule.js';
import { PriorityMark } from './PriorityMenu.js';
import { priorityLevel } from '../lib/task-facts.js';
import AgentResponse from './AgentResponse.js';
import BrandIcon from './BrandIcon.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import { emailMeta } from './EmailList.js';
import EmailHeaders from './EmailHeaders.js';
import EmailSnoozeMenu from './EmailSnoozeMenu.js';
import EmailTaskMenu from './EmailTasks.js';
import EmailAttachments from './EmailAttachments.js';
import EmailThread, { archiveEmail, snoozeEmail, trashEmail } from './EmailThread.js';
import LazyMarkdown from './LazyMarkdown.js';
import { OvernightActions, OvernightReport, ReviewLater } from './Overnight.js';
import DecisionRequest, { openQuestion } from './DecisionRequest.js';
import Pinned, { DecisionSlots, useRoomForChoices } from './DecisionSlots.js';
import Recommendation, { useRecommendation } from './Recommendation.js';
import SnoozeMenu from './SnoozeMenu.js';
import { DecisionArtifacts } from './TaskArtifacts.js';
import { agentMarkOf } from './agentMark.js';
import { HoldBadge, SourceBadge, useTaskChange } from './TaskList.js';
import WorkLeftBadge from './WorkLeftBadge.js';
import { taskWorkLeft } from '../lib/agent-runs.js';
import WaitingDialog from './WaitingDialog.js';
import { undoWrapUp } from '../lib/undo-wrap-up.js';
import { Badge, Button, Kbd, Dialog, DialogContent, DialogDescription, DialogTitle, ProgressBar } from '@seferdesign/ui';

// The actions as a grid of equal buttons, two to a row: the label on the left, its ⌘ number on the right.
// Each child is numbered by a CSS counter (`.decision-actions` in globals.css), and ⌘1, ⌘2… press them in that order (`keys` below).
// At a phone's width a long label wraps rather than spill out of its column.
const actions = 'decision-actions -ml-2 flex flex-wrap gap-1 [&>*]:h-8 [&>*]:border-0 [&>*]:bg-transparent [&>*]:px-2 [&>*]:font-normal [&>*]:text-muted-foreground [&>*]:shadow-none [&>*:hover]:bg-hover [&>*:hover]:text-foreground';

/** What a card is about, in small words above its title. */
function Reason({ children }) {
  return <p className="flex items-center gap-1 text-xs text-muted-foreground">{children}</p>;
}

/** The task's own description, a few lines of it, read when the card shows (the lists do not carry it). */
export function Excerpt({ id }) {
  const [body, setBody] = useState('');
  useEffect(() => {
    let alive = true;
    apiFetch(`/tasks/${id}`).then((task) => { if (alive) setBody(String(task.body || '').trim()); }).catch(() => {});
    return () => { alive = false; };
  }, [id]);
  if (!body) return null;
  return (
    <div className="max-h-32 overflow-hidden rounded-md border border-border bg-muted/30 px-3 py-2 text-sm [mask-image:linear-gradient(to_bottom,black_70%,transparent)]">
      <LazyMarkdown taskChips={false}>{body.slice(0, 600)}</LazyMarkdown>
    </div>
  );
}

/**
 * What the card shows of the task: every question its agents are waiting on (answering the last one decides it) and the AI's latest answer,
 * else a little of the description.
 */
function Asked({ id, onAnswered, onLoaded, pickFor, pick, replying, onReplied, pane = false }) {
  const [task, setTask] = useState(null);
  const answered = useRef(new Set());
  const roomForChoices = useRoomForChoices();
  useEffect(() => {
    let alive = true;
    const loaded = (found) => { setTask(found); onLoaded({ asking: (found.thread_states || []).filter(openQuestion), response: found.agent_response }); };
    apiFetch(`/tasks/${id}`).then((found) => { if (alive) loaded(found); }).catch(() => { if (alive) loaded({}); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!task) return null;
  const asking = (task.thread_states || []).filter(openQuestion);
  const response = task.agent_response;
  // Beside Needs Me's list the artifacts come after what you can decide, so the choices are not pushed down.
  const artifacts = pane ? null : <DecisionArtifacts taskId={id} asking={asking} />;
  if (!asking.length && !response) return <><Excerpt id={id} />{artifacts}</>;
  const answer = (thread) => {
    answered.current.add(thread.id);
    if (answered.current.size >= asking.length) onAnswered();
  };
  return (
    <>
      {asking.map((thread) => <DecisionRequest key={thread.id} taskId={id} thread={thread} named={asking.length > 1} pick={thread.id === pickFor ? pick : null} deciding keyed={pane && asking.length === 1} pinned={asking.length === 1 && roomForChoices} onAnswered={() => answer(thread)} />)}
      {response ? <AgentResponse response={response} body={String(task.body || '').trim()} source={task.source} taskId={id} replying={replying} onSent={onReplied} /> : null}
      {artifacts}
    </>
  );
}

/** A task that needs you: its facts, and what you can decide about it. `onDecided` takes it out of the loop. */
function TaskCard({ item, onDecided, pane = false }) {
  const { current, change } = useTaskChange(item.task);
  const [waiting, setWaiting] = useState(false);
  const [detail, setDetail] = useState(null);
  const [replying, setReplying] = useState(false);
  const router = useRouter();
  // The reason is the badge above the title, so what the pills would say again is left out: the agent's mark in the agents section, the
  // hold badge where it is the reason (a snooze that ended, in review), and "Overdue" (the day stays).
  const agent = item.section === 'agents' ? null : agentMarkOf(current);
  const workLeft = taskWorkLeft(current);
  const dates = taskDates(current).map((date) => (item.section === 'overdue' && date.kind === 'overdue' ? { ...date, text: date.text.replace(/^Overdue/, 'Due') } : date));
  const showsHold = !['woke', 'in_review', 'responses'].includes(item.section);
  const { all: standings } = standing(current.pr_status);
  const closed = current.state === 'done';
  const canLaunch = Boolean(current.project_repos?.length);
  const hasThread = Boolean(current.thread_status);
  const act = async (body) => { if (await change(body)) onDecided(); };
  // Planned in the usual way: three days later, as in the lists' Wait again.
  const waitAgain = async () => {
    const day = addDays(today(), 3);
    if (await change({ wait_again: true, follow_up_on: day })) { toast.success(`Still waiting. Follow up ${formatDate(day)}`); onDecided(); }
  };
  const statusChangeable = current.kind !== 'pr' && canChangeStatus(current) && !closed;
  const wrapping = item.section === 'wrap_up';
  const night = item.overnight ?? null;
  const [busy, setBusy] = useState(false);
  // Merged, to wrap up: as its row does (done where pm can, nothing said), or off the list; either can be undone.
  async function wrapUp(skip) {
    setBusy(true);
    try {
      const body = skip ? { skip: true } : { mark_done: item.can_finish && !closed };
      const answer = await apiFetch(`/tasks/${current.id}/wrap-up`, { method: 'POST', body: { ...body, today: today() } });
      const action = { label: 'Undo', onClick: () => undoWrapUp(current, answer, () => router.refresh()) };
      if (skip) toast(`Skipped “${current.title}”`, { action });
      else if (answer.steps?.done && !answer.steps.done.ok) toast.warning(`Wrapped up “${current.title}”, but it is not done`, { action, description: answer.steps.done.error });
      else toast.success(`Wrapped up “${current.title}”`, { action });
      router.refresh();
      onDecided();
    } catch (error) {
      toast.error(skip ? 'Could not skip that' : 'Could not wrap that up', { description: error.message });
    } finally {
      setBusy(false);
    }
  }
  const wrong = closed ? [] : prFixes(current);
  const pullUrl = item.result?.action === 'open_pr' ? item.result.url : null;
  const replyable = Boolean(detail?.response?.can_reply);

  const ask = taskRecommendation(item, current, detail);
  const { questions, open } = ask;
  const { pick, pending } = useRecommendation(ask.about, ask.request);
  const marked = (label) => (!questions.length && pick?.choice === label ? { 'data-recommended': '' } : {});

  // In the pane only what warns is said of the task: the list and "Open task" have the rest.
  const warnings = [
    ...standings.filter((entry) => entry.tone === 'bad').map((entry) => <span key={entry.key} className="font-medium text-danger">{entry.text}</span>),
    ...dates.filter((date) => date.kind === 'overdue' || date.kind === 'missed').map((date) => <span key={date.kind} className="font-medium text-danger">{date.text}</span>)
  ];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {pane ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {current.project_id ? <Link href={`/projects/${current.project_id}`} className="hover:underline">{current.project_name}</Link> : <span>{current.client_name || item.reason}</span>}
            {priorityLevel(current.priority) && !closed ? <PriorityMark priority={current.priority} /> : null}
            {showsHold ? <HoldBadge task={current} /> : null}
            {workLeft ? <WorkLeftBadge left={workLeft} /> : null}
            {warnings}
          </div>
          {item.question?.title ? null : <h2 className="text-2xl font-semibold leading-tight [overflow-wrap:anywhere]">{current.title}</h2>}
        </div>
      ) : <div className="grid gap-2">
        <Reason>{item.reason}</Reason>
        <div className="flex items-start gap-2">
          {priorityLevel(current.priority) && !closed ? <span className="pt-2"><PriorityMark priority={current.priority} /></span> : null}
          <Link href={`/tasks/${current.id}`} className={item.question?.title ? 'text-sm leading-snug hover:underline' : 'text-2xl font-semibold leading-tight hover:underline'}>{current.title}</Link>
          <Button asChild variant="ghost" size="icon" className="ml-auto size-7 shrink-0 text-muted-foreground"><Link href={`/tasks/${current.id}`} aria-label="Open the task" title="Open the task"><ExternalLink aria-hidden="true" /></Link></Button>
        </div>
        <div className="task-meta [&_[data-slot=badge]]:border-0 [&_[data-slot=badge]]:px-0">
          {current.client_slug ? <ClientPill slug={current.client_slug} name={current.client_name} task={current} /> : null}
          {current.project_id ? <ProjectPill id={current.project_id} name={current.project_name} /> : null}
          <SourceBadge task={current} />
          {showsHold ? <HoldBadge task={current} /> : null}
          {agent ? <Badge variant="outline" className={`gap-1 px-1.5 py-0 text-[11px] font-normal ${agent.color}`}><agent.Icon className="size-3" aria-hidden="true" />{agent.text}</Badge> : null}
          {workLeft ? <WorkLeftBadge left={workLeft} /> : null}
          {standings.map((entry) => <span key={entry.key} className={entry.tone === 'bad' ? 'font-medium text-danger' : entry.tone === 'good' ? 'text-success' : undefined}>{entry.text}</span>)}
          {dates.filter((date) => date.kind === 'overdue' || date.kind === 'due' || date.kind === 'planned' || date.kind === 'missed').map((date) => (
            <span key={date.kind} className={date.kind === 'overdue' || date.kind === 'missed' ? 'font-medium text-danger' : undefined}>{date.text}</span>
          ))}
        </div>
      </div>}
      {item.section === 'assigned' && current.assigned_at ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><UserRoundPlus className="size-4 text-info" aria-hidden="true" />{current.assigned_by ? `Assigned by ${current.assigned_by}` : 'Assigned to you'} {timeAgo(current.assigned_at)}</p>
      ) : null}
      {current.new_reply && current.email_reply ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Mail className="size-4 text-info" aria-hidden="true" />
          <a href={current.email_reply.url} {...(current.email_reply.opens_in === 'apple_mail' ? {} : { target: '_blank', rel: 'noreferrer' })} className="hover:underline">{current.email_reply.from_name} replied {timeAgo(current.email_reply.at)}</a>
        </p>
      ) : null}
      {night ? <OvernightReport run={night} /> : <Asked pane={pane} id={current.id} onAnswered={onDecided} onLoaded={setDetail} pickFor={open?.id} pick={pick} replying={replying} onReplied={() => { router.refresh(); onDecided(); }} />}
      <Pinned slot="actions">
      <Recommendation pick={questions.length ? null : pick} pending={pending} />
      <div className={pane ? 'decision-actions needs-actions' : actions} role="group" aria-label="Decide">
        {night ? <OvernightActions run={night} task={current} onDecided={onDecided} /> : null}
        {night && statusChangeable && current.hold !== 'in_review' ? <ReviewLater onClick={() => act({ status: 'in_review' })} /> : null}
        {wrapping ? (
          <>
            <Button {...marked('Wrap up')} type="button" variant="outline" disabled={busy} onClick={() => wrapUp(false)}><PackageCheck aria-hidden="true" /> Wrap up</Button>
            <Button {...marked('Skip wrap-up')} type="button" variant="outline" disabled={busy} onClick={() => wrapUp(true)}><SkipForward aria-hidden="true" /> Skip wrap-up</Button>
            <Button asChild variant="outline"><Link href={`/workflows/wrap-up?task=${current.id}`}><FileText aria-hidden="true" /> Details</Link></Button>
          </>
        ) : null}
        {wrong.map(({ followup, text }) => (
          <Button key={followup} {...marked('Fix with agent')} type="button" variant="outline" disabled={!canLaunch} title={canLaunch ? text : 'Set the project\'s repository folder first'}
            onClick={() => { launch({ taskId: current.id, followup, repos: current.project_repos }); onDecided(); }}>
            <Bot aria-hidden="true" /> {wrong.length === 1 ? 'Fix with agent' : followup === 'fix_ci' ? 'Fix checks with agent' : 'Fix review with agent'}
          </Button>
        ))}
        {pullUrl ? <Button asChild variant="outline"><a href={pullUrl} target="_blank" rel="noopener noreferrer"><GitPullRequest aria-hidden="true" /> Open pull request</a></Button> : null}
        {replyable ? <Button {...marked('Reply')} type="button" variant="outline" aria-pressed={replying} onClick={() => setReplying((now) => !now)}><Reply aria-hidden="true" /> Reply</Button> : null}
        {statusChangeable ? (
          <Button {...marked('Mark done')} type="button" variant="outline" data-quiet onClick={() => act({ status: 'done' })}><Check aria-hidden="true" /> Mark done</Button>
        ) : null}
        {item.section === 'assigned' ? (
          <Button {...marked('Got it')} type="button" variant="outline" onClick={async () => { if (await change({ assignment_seen: true })) onDecided(); }}><Check aria-hidden="true" /> Got it</Button>
        ) : null}
        {current.new_reply && statusChangeable ? (
          <>
            <Button {...marked('Handled')} type="button" variant="outline" onClick={() => act({ status: 'in_progress' })}><CheckCheck aria-hidden="true" /> Handled</Button>
            <Button {...marked('Wait 3 days')} type="button" variant="outline" onClick={waitAgain}><Hourglass aria-hidden="true" /> Wait 3 days</Button>
          </>
        ) : null}
        {closed ? null : <SnoozeMenu task={current} labeled buttonProps={{ ...marked('Snooze'), 'data-quiet': true }} onSnooze={(day, at) => act({ snooze: day, ...(at && { snooze_at: at }) })} />}
        {hasThread && current.thread_link ? (
          <Button {...marked('Chat with Agent')} asChild variant="outline"><a href={appLink(current.thread_link)} onClick={onDecided}><MessageSquare aria-hidden="true" /> Chat with Agent</a></Button>
        ) : closed || night ? null : (
          <Button {...marked('Start an agent')} type="button" variant="outline" disabled={!canLaunch} title={canLaunch ? 'Start an agent for this task in a new worktree' : 'Set the project\'s repository folder to launch work'}
            onClick={() => { launch({ taskId: current.id, repos: current.project_repos }); onDecided(); }}><Rocket aria-hidden="true" /> Start an agent</Button>
        )}
        {statusChangeable && current.hold !== 'waiting' ? <Button {...marked('Waiting…')} type="button" variant="outline" data-quiet onClick={() => setWaiting(true)}><Hourglass aria-hidden="true" /> Waiting…</Button> : null}
      </div>
      </Pinned>
      {pane && !night ? <DecisionArtifacts taskId={current.id} asking={(detail?.asking) || []} /> : null}
      {waiting ? <WaitingDialog task={current} open={waiting} onOpenChange={setWaiting} onSave={async (fields) => { const worked = await change({ status: 'waiting', ...fields }); if (worked) onDecided(); return worked; }} /> : null}
    </div>
  );
}

/** A pull request someone asked you to review: it is read at GitHub, so deciding is going there. */
function ReviewCard({ item, onDecided }) {
  const { request } = item;
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Reason><GitPullRequest className="size-3" aria-hidden="true" />{item.reason}</Reason>
        <a href={request.url} target="_blank" rel="noreferrer" className="text-xl font-semibold leading-snug hover:underline">{request.title}</a>
        <div className="task-meta">
          <span>{request.repo}#{request.number}</span>
          {request.author ? <span>by {request.author}</span> : null}
        </div>
      </div>
      <Pinned slot="actions">
        <div className={actions} role="group" aria-label="Decide">
          <Button asChild variant="outline"><a href={request.url} target="_blank" rel="noreferrer" onClick={onDecided}><GitPullRequest aria-hidden="true" /> Review at GitHub</a></Button>
        </div>
      </Pinned>
    </div>
  );
}

/** An @-mention at GitHub, Linear or ClickUp: read at its source, and Got it takes it off the list. */
function MentionCard({ item, onDecided }) {
  const { mention } = item;
  const [busy, setBusy] = useState(false);
  async function dismiss() {
    setBusy(true);
    try {
      await apiFetch('/attention/mentions/dismiss', { method: 'POST', body: { key: mention.key } });
      onDecided();
    } catch (error) {
      toast.error('Could not dismiss that', { description: error.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Reason><BrandIcon source={mention.source} className="size-3" />{item.reason}</Reason>
        <div className="flex items-start gap-2">
          <a href={mention.url} target="_blank" rel="noopener noreferrer" className="text-xl font-semibold leading-snug hover:underline">{mention.title}</a>
          <Button asChild variant="ghost" size="icon" className="ml-auto size-7 shrink-0 text-muted-foreground">
            <a href={mention.url} target="_blank" rel="noopener noreferrer" aria-label={`Open at ${sourceLabels[mention.source] || mention.source}`} title={`Open at ${sourceLabels[mention.source] || mention.source}`}><ExternalLink aria-hidden="true" /></a>
          </Button>
        </div>
        {mention.excerpt ? <p className="line-clamp-4 text-sm text-muted-foreground">{mention.excerpt}</p> : null}
        <div className="task-meta">
          {mention.by ? <span>by {mention.by}</span> : null}
          {mention.ref ? <span>{mention.ref}</span> : null}
          <span>{sourceLabels[mention.source] || mention.source}</span>
          <span>{timeAgo(mention.at)}</span>
        </div>
      </div>
      <Pinned slot="actions">
        <div className={actions} role="group" aria-label="Decide">
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss}><Check aria-hidden="true" /> Got it</Button>
        </div>
      </Pinned>
    </div>
  );
}

/** An email in your Gmail inbox: Reply opens the conversation and a box to answer it (and archives it once sent), Archive takes it out of the inbox, Delete moves it to Trash. */
function EmailCard({ item, onDecided }) {
  const { email } = item;
  const [replying, setReplying] = useState(false);
  const [busy, setBusy] = useState(false);
  // What the newest message says (without quotes or signature), read when the card shows; Gmail's snippet until then.
  const [latest, setLatest] = useState('');
  const [read, setRead] = useState(false);
  const [newest, setNewest] = useState(null);
  useEffect(() => {
    let alive = true;
    apiFetch(`/email/${email.account_id}/${email.id}`).then((thread) => { if (alive) { setLatest(thread.latest_text || ''); setNewest(thread.thread?.at(-1) ?? null); } }).catch(() => {})
      .finally(() => { if (alive) setRead(true); });
    return () => { alive = false; };
  }, [email.account_id, email.id]);
  const ask = emailRecommendation(item, read ? latest : null);
  const { pick, pending } = useRecommendation(ask.about, ask.request);
  const marked = (label) => (pick?.choice === label ? { 'data-recommended': '' } : {});
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Reason><Mail className="size-3" aria-hidden="true" />{item.reason}</Reason>
        <p className="text-xl font-semibold leading-snug">{email.subject}</p>
        <EmailHeaders message={email} />
        {replying ? null : latest ? (
          <div role="region" aria-label="Latest message" className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">{latest}</div>
        ) : email.snippet ? <p className="line-clamp-4 text-sm text-muted-foreground">{email.snippet}</p> : null}
        {replying ? null : <EmailAttachments message={newest} />}
        <div className="task-meta">{emailMeta(email).map((part) => <span key={part}>{part}</span>)}</div>
      </div>
      {replying ? <EmailThread email={email} autoFocus onSent={onDecided} /> : null}
      <Pinned slot="actions">
      <Recommendation pick={pick} pending={pending} />
      <div className={actions} role="group" aria-label="Decide">
        <Button {...marked('Reply')} type="button" variant="outline" aria-pressed={replying} onClick={() => setReplying((now) => !now)}><Reply aria-hidden="true" /> Reply</Button>
        <Button {...marked('Archive')} type="button" variant="outline" disabled={busy} onClick={async () => { setBusy(true); if (await archiveEmail(email)) onDecided(); else setBusy(false); }}><Archive aria-hidden="true" /> Archive</Button>
        <Button type="button" variant="outline" disabled={busy} title="Move to Trash: Gmail empties it after 30 days" onClick={async () => { setBusy(true); if (await trashEmail(email)) onDecided(); else setBusy(false); }}><Trash2 aria-hidden="true" /> Delete</Button>
        <EmailTaskMenu email={email} buttonProps={marked('Task')} size="default" disabled={busy} onLinked={() => {}} />
        <EmailSnoozeMenu email={email} buttonProps={marked('Snooze')} labeled size="default" disabled={busy} onSnooze={async (day, at) => { setBusy(true); if (await snoozeEmail(email, day, at)) onDecided(); else setBusy(false); }} />
      </div>
      </Pinned>
    </div>
  );
}

const cards = { task: TaskCard, review_request: ReviewCard, mention: MentionCard, email: EmailCard };

/** The card of one item of Needs Me (see `decisionQueue`): in Decide, and beside the list on a wide screen. */
export function DecisionCard({ item, onDecided, pane = false }) {
  const Card = cards[item.kind];
  return <Card item={item} onDecided={onDecided} {...(item.kind === 'task' && { pane })} />;
}

/**
 * Needs Me's "Decide" button (SDC-241): a modal that goes through what is waiting on you one item at a time, with the few things you can do about
 * it (mark done, snooze, chat with agent, got it…). The arrows (and ← →) skip: a skipped item goes to the back of the loop, and ‹ brings it
 * forward again. It loops until every item has been decided; closing is always allowed. `autoStart` opens it at once (the palette's command).
 */
export default function DecisionMode({ sections, autoStart = false }) {
  const router = useRouter();
  const [queue, setQueue] = useState(null);
  const [choicesSlot, setChoicesSlot] = useState(null);
  const [actionsSlot, setActionsSlot] = useState(null);
  const slots = useMemo(() => ({ choices: choicesSlot, actions: actionsSlot }), [choicesSlot, actionsSlot]);
  const total = useRef(0);
  const items = decisionQueue(sections);
  const open = queue !== null;

  const start = () => { total.current = items.length; setQueue(items); };
  const close = () => {
    setQueue(null);
    if (autoStart && window.location.search.includes('decide')) router.replace('/attention');
  };
  const started = useRef(false);
  useEffect(() => {
    if (!autoStart || started.current || !items.length) return;
    started.current = true;
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  const front = queue?.[0];
  const left = queue?.length || 0;
  const done = total.current - left;

  // ⌘← and ⌘→ go through the loop, and ⌘1 to ⌘9 press an agent's choices and then the card's actions, in the order they are listed (a menu opens), unless you are typing
  // (a date, a field). Ctrl does the same off the Mac.
  function keys(event) {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"]')) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); setQueue(skipped); return; }
    if (event.key === 'ArrowLeft') { event.preventDefault(); setQueue(wentBack); return; }
    if (!/^[1-9]$/.test(event.key)) return;
    const action = event.currentTarget.querySelectorAll('[data-decision-choice], .decision-actions > *')[Number(event.key) - 1];
    if (!action) return;
    event.preventDefault();
    if (action.disabled || action.getAttribute('aria-disabled') === 'true') return;
    if (action.getAttribute('aria-haspopup') === 'menu') {
      action.focus();
      action.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    } else action.click();
  }

  if (!items.length && !open) return null;
  return (
    <>
      <Button type="button" size="sm" variant="ghost" data-slot="button" onClick={start}>Decide all</Button>
      <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
        <DialogContent className="flex max-h-[96dvh] max-w-4xl flex-col max-sm:gap-3 max-sm:p-4" onKeyDown={keys}>
          <div className="grid shrink-0 gap-1 pr-6">
            <DialogTitle>Decide</DialogTitle>
            <DialogDescription>
              {left ? `${left} of ${total.current} left. Skipped items come back at the end.` : 'Every item has been decided.'}
            </DialogDescription>
            <ProgressBar className="mt-1" size="sm" tone="success" value={total.current ? done / total.current : 0} label="Decided" valueText={`${done} of ${total.current}`} />
          </div>
          {front ? (
            <>
              {/* What the card is about scrolls; what you can decide stays on screen under it (SDC-335). */}
              <DecisionSlots.Provider value={slots}>
                <div className="decision-card flex min-h-0 min-w-0 flex-col gap-4" aria-live="polite">
                  <div key={front.key} className="-m-1 min-h-44 shrink-[100] overflow-y-auto p-1" data-testid="decision-content"><DecisionCard item={front} onDecided={() => setQueue((now) => decided(now, front.key))} /></div>
                  <div className="-m-1 grid max-h-[45dvh] min-h-0 grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-1 empty:hidden">
                    <div ref={setChoicesSlot} className="grid gap-3 empty:hidden" />
                    <div ref={setActionsSlot} className="grid gap-3 empty:hidden" />
                  </div>
                </div>
              </DecisionSlots.Provider>
              <div className="flex shrink-0 items-center justify-between border-t border-border pt-3">
                <Button type="button" variant="ghost" size="sm" disabled={left < 2} onClick={() => setQueue(wentBack)} aria-label="Previous item" title="Previous item (⌘←)"><ChevronLeft aria-hidden="true" /> Back <Kbd>⌘←</Kbd></Button>
                <Button type="button" variant="ghost" size="sm" disabled={left < 2} onClick={() => setQueue(skipped)} aria-label="Skip to the next item" title="Skip: it comes back at the end (⌘→)"><Kbd>⌘→</Kbd> Skip<ChevronRight aria-hidden="true" /></Button>
              </div>
            </>
          ) : (
            <div className="grid justify-items-center gap-3 py-6 text-center">
              <CircleCheck className="size-10 text-success" aria-hidden="true" />
              <p className="text-lg font-medium">All decided</p>
              <p className="text-sm text-muted-foreground">Nothing is left in the loop.</p>
              <Button type="button" onClick={close}>Close</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
