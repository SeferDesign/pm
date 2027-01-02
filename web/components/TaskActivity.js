'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChevronRight, GitPullRequest, ListPlus, MessageSquare, MoreHorizontal, PackageCheck, Pencil, Plus, Rocket, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { shortAgo } from '../lib/agent-runs.js';
import { canComment, canHaveSubtasks, linkTarget, timeAgo } from '../lib/format.js';
import { commentDraft, withoutLeadIn } from '../lib/comment-draft.js';
import { imageFilesOf, imageMarkdown, uploadImage, uploadingMarkdown } from '../lib/images.js';
import { launch, sendThreadMessage } from '../lib/launch.js';
import Markdown from './Markdown.js';
import MarkdownField from './MarkdownField.js';
import MarkdownPreview from './MarkdownPreview.js';
import NewTaskDialog from './NewTaskDialog.js';
import { useTaskPage } from './TaskPageContext.js';
import { ActivityItem, ActivityList, Badge, Button, Composer, DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';

/** How many events show before "earlier". */
const shownFirst = 4;

const icons = { agent: Bot, run: Search, pull_request: GitPullRequest, wrap_up: PackageCheck };

/** When, in a word ("12m", "2h"), with the whole of it on the pointer; a link where there is somewhere to go. */
function When({ at, url }) {
  const short = shortAgo(at);
  const title = timeAgo(at);
  const said = <span suppressHydrationWarning>{short === 'now' ? 'now' : short}</span>;
  return url ? <a href={url} {...linkTarget(url)} title={`${title}: open at its source`} className="hover:text-foreground hover:underline">{said}</a> : <span title={title} suppressHydrationWarning>{said}</span>;
}

/** Whether a comment reads as one plain line, to sit beside its author's name. */
const oneLine = (text) => !/[\n*_`#[\]<>|!~]/.test(text.trim()) && !/^\s*(?:[-+]|\d+[.)])\s/.test(text);

/**
 * What can be made of a comment (SDC-219), most useful on the AI's answer to a research: an agent started on it (a new thread of this task,
 * so it shows in the task's Agents section) and a task or subtask made from it (the New task form, started with its text).
 */
function CommentMenu({ task, comment, onTask, onSubtask, onEdit, onDelete }) {
  const canCode = Boolean(task.project_repos?.length);
  const open = task.state !== 'done';
  const agent = () => launch({ taskId: task.id, newThread: true, comment: { body: comment.body, author: comment.author }, repos: task.project_repos });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="-my-1 size-7 shrink-0 text-muted-foreground" title="Start an agent or make a task from this comment" aria-label="Actions for this comment">
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroups groups={[
          open ? [<DropdownMenuItem key="agent" disabled={!canCode} onSelect={agent} title={canCode ? 'An agent in a new worktree, with this comment in its prompt' : 'Set the project\'s repository folder first'}><Rocket aria-hidden="true" /> Start an agent from this comment</DropdownMenuItem>] : [],
          // A comment on a task made in pm is pm's own, so it can be changed (the other sources keep theirs at the source).
          onEdit ? [<DropdownMenuItem key="edit" onSelect={onEdit}><Pencil aria-hidden="true" /> Edit comment…</DropdownMenuItem>, <DropdownMenuItem key="delete" variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true" /> Delete comment…</DropdownMenuItem>] : [],
          [
            <DropdownMenuItem key="task" onSelect={onTask}><Plus aria-hidden="true" /> New task from this comment…</DropdownMenuItem>,
            canHaveSubtasks(task) ? <DropdownMenuItem key="subtask" onSelect={onSubtask}><ListPlus aria-hidden="true" /> New subtask from this comment…</DropdownMenuItem> : null
          ]
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One comment in the activity list. One the AI wrote (`by_ai`: it is posted with your account, so the source names you) is set apart so it
 * is not taken for you: a tinted row, a robot, "AI" with an Agent badge in place of your name, and a note of the account it was sent from.
 */
function Comment({ task, comment, onTask, onSubtask, onSaved, onDeleted }) {
  const ai = comment.by_ai;
  const own = task.source === 'pm';
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      const saved = await apiFetch(`/tasks/${task.id}/comments/${comment.id}`, { method: 'PATCH', body: { body: draft } });
      onSaved(saved);
      setEditing(false);
    } catch (error) {
      toast.error('Could not change the comment', { description: error.message });
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (!window.confirm('Delete this comment? That cannot be undone.')) return;
    try {
      await apiFetch(`/tasks/${task.id}/comments/${comment.id}`, { method: 'DELETE' });
      onDeleted(comment.id);
    } catch (error) {
      toast.error('Could not delete the comment', { description: error.message });
    }
  }
  const text = ai ? withoutLeadIn(comment.body) : comment.body;
  const inline = !editing && !ai && text.trim() && oneLine(text);
  return (
    <ActivityItem icon={ai ? <Bot /> : <MessageSquare />} time={<When at={comment.created_at} url={comment.url} />} dateTime={comment.created_at} data-testid="task-comment" data-by-ai={ai ? 'true' : undefined}
      className={ai ? '-mx-2 rounded-md bg-info-soft/50 px-2 py-1.5' : undefined}
      detail={editing ? (
        <div className="grid gap-2 text-foreground">
          <MarkdownField value={draft} onChange={setDraft} ariaLabel="Edit comment" minHeight="5rem" links onSubmit={() => { if (!saving && draft.trim()) save(); }} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
            <Button type="button" size="sm" onClick={save} disabled={saving || !draft.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      ) : inline ? null : text.trim() ? <div className="text-foreground" data-image-gallery=""><Markdown breaks>{text}</Markdown></div> : <p>No text.</p>}>
      <div className="flex min-w-0 items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
          {ai ? (
            <>
              <span className="font-semibold">AI</span>
              <Badge variant="info"><Bot aria-hidden="true" />Agent</Badge>
              {comment.author ? <span className="text-xs text-muted-foreground" title={`Posted from ${comment.author}'s account`}>via {comment.author}</span> : null}
            </>
          ) : <span className="font-semibold">{comment.author || 'Someone'}{inline ? ':' : ''}</span>}
          {inline ? <span>{text.trim()}</span> : null}
          {comment.edited ? <span className="text-xs text-muted-foreground">(edited)</span> : null}
        </span>
        {comment.body.trim() ? <CommentMenu task={task} comment={comment} onTask={onTask} onSubtask={onSubtask} onEdit={own ? () => { setDraft(comment.body); setEditing(true); } : null} onDelete={own ? remove : null} /> : null}
      </div>
    </ActivityItem>
  );
}

/**
 * The box you write in, at the head of the activity: a comment on the task (where its source takes them) or, with an agent thread still
 * open, a message to it. Pictures pasted or dropped in are kept and written into the text, and shown under the box until it is sent.
 */
function Write({ task, onAdded }) {
  const page = useTaskPage();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  // A ref, not the state: ⌘↩ pressed twice must not send twice before the next render.
  const busy = useRef(false);
  const uploads = useRef(0);
  const thread = page?.thread;
  const modes = [
    canComment(task) ? { value: 'comment', label: 'Comment', icon: <MessageSquare aria-hidden="true" /> } : null,
    thread ? { value: 'ai', label: 'AI', icon: <Bot aria-hidden="true" /> } : null
  ].filter(Boolean);
  if (!modes.length) return null;
  const mode = modes.find((item) => item.value === page.mode)?.value ?? modes[0].value;

  async function send() {
    if (busy.current || !draft.trim()) return;
    busy.current = true;
    setSending(true);
    try {
      if (mode === 'ai') {
        if (await sendThreadMessage({ taskId: task.id, threadId: thread.thread_id, text: draft.trim(), label: thread.title })) setDraft('');
      } else {
        const made = await apiFetch(`/tasks/${task.id}/comments`, { method: 'POST', body: { body: draft } });
        onAdded(made);
        setDraft('');
        toast.success(made.message || 'Added the comment');
      }
    } catch (error) {
      toast.error('Could not add the comment', { description: error.message });
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  // Written as a placeholder at once, then swapped for its address when it is kept (or taken away again when it cannot be).
  function attach(event, transfer) {
    const files = imageFilesOf(transfer);
    if (!files.length) return;
    event.preventDefault();
    for (const file of files) {
      const marker = uploadingMarkdown(++uploads.current);
      setDraft((text) => `${text}${text && !text.endsWith('\n') ? '\n' : ''}${marker}`);
      uploadImage(file).then((url) => setDraft((text) => text.replace(marker, imageMarkdown(url)))).catch((error) => {
        setDraft((text) => text.replace(marker, ''));
        toast.error('Could not add the picture', { description: error.message });
      });
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      <Composer value={draft} onChange={setDraft} onSubmit={send} busy={sending} textareaRef={page.composer}
        label={mode === 'ai' ? 'Message AI' : 'New comment'} placeholder={mode === 'ai' ? 'Message AI…' : 'Write a comment…'} submitLabel={mode === 'ai' ? 'Send' : 'Comment'}
        modes={modes} mode={mode} onModeChange={page.setMode}
        onPaste={(event) => attach(event, event.clipboardData)} onDrop={(event) => attach(event, event.dataTransfer)} />
      {/!\[[^\]]*\]\([^)]+\)/.test(draft) ? <div className="text-sm" aria-label="Preview"><MarkdownPreview value={draft} /></div> : null}
    </div>
  );
}

/**
 * What has happened to a task, newest first: the agent's and pull request's events pm keeps (`task.activity`) with its comments, which are
 * read live from its source (GitHub, ClickUp or Linear; a task made in pm keeps its own). The box to write in heads it.
 */
export default function TaskActivity({ task }) {
  const [comments, setComments] = useState(null);
  const [problem, setProblem] = useState(null);
  const [all, setAll] = useState(false);
  // The New task form made from a comment: which kind, and the text it starts with.
  const [making, setMaking] = useState(null);
  const page = useTaskPage();
  const commentable = canComment(task);
  const made = useMemo(() => (making ? commentDraft(making.comment.body) : null), [making]);

  const load = useCallback(async () => {
    if (!commentable) return;
    setProblem(null);
    try {
      setComments(await apiFetch(`/tasks/${task.id}/comments`));
    } catch (error) {
      setProblem(error.message);
    }
  }, [task.id, commentable]);
  useEffect(() => { load(); }, [load]);

  const events = [
    ...(task.activity || []).map((event, index) => ({ key: `${event.kind}-${event.at}-${index}`, at: event.at, event })),
    ...(comments || []).map((comment) => ({ key: `comment-${comment.id}`, at: comment.created_at, comment }))
  ].sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  if (!events.length && !commentable && !page?.thread) return null;
  const shown = all ? events : events.slice(0, shownFirst);
  const earlier = events.length - shownFirst;

  return (
    <section className="grid min-w-0 gap-3" aria-label="Activity" data-testid="task-comments">
      <div className="section-heading"><h2>Activity</h2></div>
      <Write task={task} onAdded={(added) => setComments((now) => [...(now || []), added])} />
      {problem ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-4 py-3 text-sm text-muted-foreground" role="alert">
          <span>Could not load the comments: {problem}</span>
          <Button type="button" variant="ghost" size="sm" onClick={load}>Try again</Button>
        </div>
      ) : commentable && comments === null ? <p className="text-sm text-muted-foreground" role="status">Loading the comments…</p> : null}
      {shown.length ? (
        <ActivityList>
          {shown.map(({ key, event, comment }) => {
            if (comment) return <Comment key={key} task={task} comment={comment} onSaved={(saved) => setComments((now) => now.map((item) => (item.id === saved.id ? saved : item)))} onDeleted={(id) => setComments((now) => now.filter((item) => item.id !== id))} onTask={() => setMaking({ kind: 'task', comment })} onSubtask={() => setMaking({ kind: 'subtask', comment })} />;
            const Icon = icons[event.kind] || Bot;
            return (
              <ActivityItem key={key} icon={<Icon />} time={<When at={event.at} />} dateTime={event.at}>
                {event.url ? <a href={event.url} {...linkTarget(event.url)} className="hover:underline">{event.text}</a> : event.text}
              </ActivityItem>
            );
          })}
        </ActivityList>
      ) : null}
      {earlier > 0 ? (
        <button type="button" aria-expanded={all} onClick={() => setAll((open) => !open)} className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-sm text-[0.8125rem] text-muted-foreground hover:text-foreground">
          <ChevronRight className={`size-4 ${all ? 'rotate-90' : ''}`} aria-hidden="true" />{earlier} earlier
        </button>
      ) : null}
      {making ? (
        <NewTaskDialog key={making.kind} open onOpenChange={(next) => { if (!next) setMaking(null); }} initial={made}
          {...(making.kind === 'subtask'
            ? { parent: { id: task.id, title: task.title, source: task.source } }
            : { client: task.client_slug ? { slug: task.client_slug } : null, project: task.project_id ? { id: task.project_id } : null })} />
      ) : null}
    </section>
  );
}
