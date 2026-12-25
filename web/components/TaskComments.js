'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Bot, ChevronDown, ListPlus, MessageSquare, MoreHorizontal, Pencil, Plus, Rocket, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { canHaveSubtasks, linkTarget, plural, timeAgo } from '../lib/format.js';
import { commentDraft, withoutLeadIn } from '../lib/comment-draft.js';
import { launch } from '../lib/launch.js';
import Markdown from './Markdown.js';
import MarkdownField from './MarkdownField.js';
import NewTaskDialog from './NewTaskDialog.js';
import { cn } from '../lib/utils.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger, Badge, Button } from '@seferdesign/ui';

/** A round picture of who wrote it, or their first letter where the source gave none. */
function Avatar({ comment }) {
  const name = comment.author || '?';
  if (comment.avatar_url) return <img src={comment.avatar_url} alt="" referrerPolicy="no-referrer" className="size-6 shrink-0 rounded-full bg-muted object-cover" />;
  return <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium uppercase text-muted-foreground">{name.slice(0, 1)}</span>;
}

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
        <Button type="button" variant="ghost" size="icon" className="ml-auto size-7 shrink-0 text-muted-foreground" title="Start an agent or make a task from this comment" aria-label="Actions for this comment">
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
 * One comment. One the AI wrote (`by_ai`: it is posted with your account, so the source names you) is set apart so it is not taken for
 * you: a colored border, a robot in place of your picture, "AI" with an Agent badge in place of your name, and a note that it was sent
 * from your account.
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
  const when = comment.url
    ? <a href={comment.url} {...linkTarget(comment.url)} className="text-xs text-muted-foreground hover:text-foreground hover:underline" title="Open at its source">{timeAgo(comment.created_at)}</a>
    : <span className="text-xs text-muted-foreground">{timeAgo(comment.created_at)}</span>;
  return (
    <li className={cn('grid gap-2 rounded-md border p-3', ai ? 'border-info/40 bg-info-soft/40' : 'border-border bg-muted/20')} data-testid="task-comment" data-by-ai={ai ? 'true' : undefined}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
        {ai ? (
          <>
            <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-info-soft text-info"><Bot className="size-3.5" /></span>
            <span className="font-medium">AI</span>
            <Badge variant="info"><Bot aria-hidden="true" />Agent</Badge>
            {comment.author ? <span className="text-xs text-muted-foreground" title={`Posted from ${comment.author}'s account`}>via {comment.author}</span> : null}
          </>
        ) : (
          <>
            <Avatar comment={comment} />
            <span className="font-medium">{comment.author || 'Someone'}</span>
          </>
        )}
        {when}
        {comment.edited ? <span className="text-xs text-muted-foreground">(edited)</span> : null}
        {comment.body.trim() ? <CommentMenu task={task} comment={comment} onTask={onTask} onSubtask={onSubtask} onEdit={own ? () => { setDraft(comment.body); setEditing(true); } : null} onDelete={own ? remove : null} /> : null}
      </div>
      {editing ? (
        <div className="grid gap-2">
          <MarkdownField value={draft} onChange={setDraft} ariaLabel="Edit comment" minHeight="5rem" onSubmit={() => { if (!saving && draft.trim()) save(); }} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
            <Button type="button" size="sm" onClick={save} disabled={saving || !draft.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      ) : comment.body.trim() ? <Markdown>{ai ? withoutLeadIn(comment.body) : comment.body}</Markdown> : <p className="text-sm text-muted-foreground">No text.</p>}
    </li>
  );
}

/**
 * The box a new comment is written in. It keeps its own draft: held by the section, every key typed would draw every comment (and parse
 * its Markdown) again.
 */
function NewComment({ task, onAdded, autoFocus = false }) {
  const [draft, setDraft] = useState('');
  // The editor owns its text between renders: a new key empties it after a comment is sent.
  const [round, setRound] = useState(0);
  const [sending, setSending] = useState(false);
  // A ref, not the state: ⌘↩ pressed twice must not send twice before the next render.
  const busy = useRef(false);

  async function send() {
    if (busy.current || !draft.trim()) return;
    busy.current = true;
    setSending(true);
    try {
      const made = await apiFetch(`/tasks/${task.id}/comments`, { method: 'POST', body: { body: draft } });
      onAdded(made);
      setDraft('');
      setRound((number) => number + 1);
      toast.success(made.message || 'Added the comment');
    } catch (error) {
      toast.error('Could not add the comment', { description: error.message });
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <>
      <MarkdownField key={round} value={draft} onChange={setDraft} onSubmit={send} autoFocus={autoFocus && round === 0} ariaLabel="New comment" placeholder={`Comment or paste a picture. Start with ${task.source === 'pm' ? '@ai' : '/ai'} to ask AI`} minHeight="6rem" />
      <div className="flex justify-end">
        <Button type="button" onClick={send} disabled={sending || !draft.trim()}><MessageSquare aria-hidden="true" /> {sending ? 'Sending…' : 'Comment'}</Button>
      </div>
    </>
  );
}

/**
 * A task's comments, read live from its source (GitHub, ClickUp or Linear; a task made in pm keeps its own) and shown as Markdown, with a box to add one: the same
 * editor as the description, so a picture can be pasted or dropped in. They are loaded here, not with the page, because the source
 * answers in its own time and may be unreachable. With none it is one "Add comment" line.
 */
export default function TaskComments({ task }) {
  const [comments, setComments] = useState(null);
  const [problem, setProblem] = useState(null);
  // Until the heading is pressed, the section is open when there are comments and folded when there are none.
  const [chosen, setChosen] = useState(null);
  // The New task form made from a comment: which kind, and the text it starts with.
  const [making, setMaking] = useState(null);
  const body = useId();
  const open = chosen ?? Boolean(comments?.length || problem);
  const made = useMemo(() => (making ? commentDraft(making.comment.body) : null), [making]);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      setComments(await apiFetch(`/tasks/${task.id}/comments`));
    } catch (error) {
      setProblem(error.message);
    }
  }, [task.id]);
  useEffect(() => { load(); }, [load]);

  // With none yet there is one quiet line, which opens the box with the cursor in it.
  if (comments?.length === 0 && !problem && chosen === null) {
    return (
      <section data-testid="task-comments">
        <button type="button" className="w-full rounded-md py-1 text-left text-sm text-muted-foreground hover:text-foreground" onClick={() => setChosen(true)}>Add comment</button>
      </section>
    );
  }

  return (
    <section className="grid gap-2" data-testid="task-comments">
      <div className="section-heading">
        <h2>
          <button type="button" onClick={() => setChosen(!open)} aria-expanded={open} aria-controls={body}
            className="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 text-left hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', !open && '-rotate-90')} />
            Comments{comments?.length ? <span className="ml-1.5 text-sm font-normal text-muted-foreground">{comments.length}</span> : null}
          </button>
        </h2>
      </div>
      <div id={body} className={cn(open ? 'grid gap-2' : 'hidden')}>
        {problem ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-4 py-3 text-sm text-muted-foreground" role="alert">
            <span>Could not load the comments: {problem}</span>
            <Button type="button" variant="ghost" size="sm" onClick={load}>Try again</Button>
          </div>
        ) : comments === null ? (
          <p className="text-sm text-muted-foreground" role="status">Loading the comments…</p>
        ) : comments.length ? (
          <ul className="grid gap-2" aria-label={plural(comments.length, 'comment')}>{comments.map((comment) => <Comment key={comment.id} task={task} comment={comment} onSaved={(saved) => setComments((now) => now.map((item) => (item.id === saved.id ? saved : item)))} onDeleted={(id) => setComments((now) => now.filter((item) => item.id !== id))} onTask={() => setMaking({ kind: 'task', comment })} onSubtask={() => setMaking({ kind: 'subtask', comment })} />)}</ul>
        ) : null}
        <NewComment autoFocus={chosen === true && comments?.length === 0} task={task} onAdded={(made) => setComments((now) => [...(now || []), made])} />
      </div>
      {making ? (
        <NewTaskDialog key={making.kind} open onOpenChange={(next) => { if (!next) setMaking(null); }} initial={made}
          {...(making.kind === 'subtask'
            ? { parent: { id: task.id, title: task.title, source: task.source } }
            : { client: task.client_slug ? { slug: task.client_slug } : null, project: task.project_id ? { id: task.project_id } : null })} />
      ) : null}
    </section>
  );
}
