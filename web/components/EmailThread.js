'use client';

import { useEffect, useRef, useState } from 'react';
import { Paperclip, Send } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { addressNames, emailTimes, participants } from '../lib/email.js';
import { formatDate, formatMoment, plural, timeAgo } from '../lib/format.js';
import EmailAttachments from './EmailAttachments.js';
import EmailHeaders from './EmailHeaders.js';
import { EmailTaskChips } from './EmailTasks.js';
import { Button, Kbd, Spinner, Textarea } from '@seferdesign/ui';

/** Archive a conversation at Gmail (it stays in All Mail). Returns whether it worked. */
export async function archiveEmail(email) {
  try {
    await apiFetch(`/email/${email.account_id}/${email.id}/archive`, { method: 'POST' });
    return true;
  } catch (error) {
    toast.error('Could not archive that', { description: error.message });
    return false;
  }
}

/** Delete: into Gmail's Trash (30 days, then Gmail empties it). Returns whether it worked. */
export async function trashEmail(email) {
  try {
    await apiFetch(`/email/${email.account_id}/${email.id}/trash`, { method: 'POST' });
    toast.success('Moved to Trash');
    return true;
  } catch (error) {
    toast.error('Could not delete that', { description: error.message });
    return false;
  }
}

/** Snooze a conversation until a day, or the moment `at` on it (`null` wakes it now). Only in pm, since Gmail's snooze is not in its API (SDC-255). Returns whether it worked. */
export async function snoozeEmail(email, day, at) {
  try {
    await apiFetch(`/email/${email.account_id}/${email.id}/snooze`, { method: 'POST', body: { until: day, ...(at && { at }) } });
    toast.success(day ? `Snoozed until ${at ? formatMoment(at) : formatDate(day)}` : 'Woken: back on Needs Me');
    return true;
  } catch (error) {
    toast.error('Could not snooze that', { description: error.message });
    return false;
  }
}

/** The start of a message, on one line, for the conversation's earlier messages when they are folded away. */
const preview = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);

/**
 * A conversation read from Gmail (as plain text: nothing from an email is shown as HTML, so no tracking pixel loads) and a box to answer it.
 * Sending replies in the same conversation. By default the conversation is archived after, so it leaves Needs Me like a finished task; untick to keep it.
 * Each message says who it is from, who it went to, who was copied and when (SDC-255), the earlier ones folded to a line, and the box says who the
 * reply goes to. `onSent` runs once the reply is out. With `fill` (the window) the messages take all the height there is and the reply box sits
 * under them, wide and short; without it (inside Decide's card) the messages stop at a height of their own. `refresh` (a number that changes) reads the
 * conversation again, for the tasks connected to it.
 */
export default function EmailThread({ email, onSent, autoFocus = false, fill = false, refresh = 0 }) {
  const [thread, setThread] = useState(null);
  const [error, setError] = useState(null);
  const [body, setBody] = useState('');
  const [all, setAll] = useState(false);
  const [archive, setArchive] = useState(true);
  const [sending, setSending] = useState(false);
  const [reload, setReload] = useState(0);
  const box = useRef(null);

  useEffect(() => {
    let alive = true;
    apiFetch(`/email/${email.account_id}/${email.id}`).then((found) => { if (alive) setThread(found); }).catch((problem) => { if (alive) setError(problem.message); });
    return () => { alive = false; };
  }, [email.account_id, email.id, refresh, reload]);
  useEffect(() => { if (autoFocus && thread) box.current?.focus(); }, [autoFocus, thread]);

  async function send(event) {
    event?.preventDefault();
    if (!body.trim() || sending) return;
    setSending(true);
    try {
      const result = await apiFetch(`/email/${email.account_id}/${email.id}/reply`, { method: 'POST', body: { body, all, archive } });
      if (result.warning) toast.warning(result.warning);
      else toast.success(`Reply sent to ${result.sent_to.join(', ')}`);
      onSent?.();
    } catch (problem) {
      toast.error('Could not send that', { description: problem.message });
    } finally {
      setSending(false);
    }
  }

  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  if (!thread) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner className="size-4" /> Reading the conversation…</div>;
  const messages = thread.thread;
  const others = participants(messages, thread.account);
  const going = all ? thread.reply_all : thread.reply;
  return (
    <div className={fill ? 'flex h-full min-h-0 flex-col gap-3' : 'grid grid-cols-[minmax(0,1fr)] gap-3'}>
      <p className="text-xs text-muted-foreground">
        {plural(messages.length, 'message')}{others.length ? ` with ${addressNames(others.slice(0, 4))}${others.length > 4 ? ` and ${others.length - 4} more` : ''}` : ''} · in {thread.account}
      </p>
      <EmailTaskChips email={email} tasks={thread.tasks} onChange={() => setReload((count) => count + 1)} />
      <div className={`grid grid-cols-[minmax(0,1fr)] content-start gap-2 overflow-y-auto pr-1 ${fill ? 'min-h-0 flex-1' : 'max-h-96'}`}>
        {messages.map((message, index) => (
          <details key={message.id} open={index >= messages.length - 1} className="group rounded-md border border-border bg-muted/30 px-3 py-2">
            <summary className="flex cursor-pointer items-baseline gap-x-2 text-sm">
              <span className="shrink-0 font-medium">{message.sent ? 'You' : message.from_name}</span>
              <span className="shrink-0 text-muted-foreground" title={timeAgo(message.at)}>{emailTimes(message).sent}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground group-open:hidden">{preview(message.text)}</span>
              {message.attachments?.length ? <span className="ml-auto shrink-0 self-center text-muted-foreground group-open:hidden" title={plural(message.attachments.length, 'attachment')}><Paperclip className="size-3" aria-hidden="true" /><span className="sr-only">{plural(message.attachments.length, 'attachment')}</span></span> : null}
            </summary>
            <EmailHeaders message={message} className="mt-2" />
            <div className="mt-2 whitespace-pre-wrap break-words border-t border-border pt-2 text-sm">{message.text || '(no text)'}</div>
            <EmailAttachments message={message} className="mt-2" />
          </details>
        ))}
      </div>
      <form onSubmit={send} className="grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2">
        <Textarea ref={box} value={body} onChange={(event) => setBody(event.target.value)} aria-label="Your reply" placeholder="Write a reply…" rows={3} className="min-h-[4.5rem] w-full"
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send(event); }} />
        {going?.to?.length ? <p className="text-xs text-muted-foreground">Replying to {addressNames(going.to)}{going.cc.length ? `, copying ${addressNames(going.cc)}` : ''}</p> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} /> Reply all</label>
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={archive} onChange={(event) => setArchive(event.target.checked)} /> Archive after sending</label>
          <Button type="submit" size="sm" className="ml-auto" disabled={sending || !body.trim()}><Send aria-hidden="true" /> {sending ? 'Sending…' : 'Send'} <Kbd>⌘↵</Kbd></Button>
        </div>
      </form>
    </div>
  );
}
