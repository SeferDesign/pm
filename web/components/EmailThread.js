'use client';

import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { timeAgo } from '../lib/format.js';
import { Button } from './ui/button.js';
import { Kbd } from './ui/kbd.js';
import { Spinner } from './ui/spinner.js';
import { Textarea } from './ui/textarea.js';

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

/**
 * A conversation read from Gmail (as plain text: nothing from an email is shown as HTML, so no tracking pixel loads) and a box to answer it.
 * Sending replies in the same conversation. By default the conversation is archived after, so it leaves Needs Me like a finished task; untick to keep it.
 * `onSent` runs once the reply is out.
 */
export default function EmailThread({ email, onSent, autoFocus = false }) {
  const [thread, setThread] = useState(null);
  const [error, setError] = useState(null);
  const [body, setBody] = useState('');
  const [all, setAll] = useState(false);
  const [archive, setArchive] = useState(true);
  const [sending, setSending] = useState(false);
  const box = useRef(null);

  useEffect(() => {
    let alive = true;
    apiFetch(`/email/${email.account_id}/${email.id}`).then((found) => { if (alive) setThread(found); }).catch((problem) => { if (alive) setError(problem.message); });
    return () => { alive = false; };
  }, [email.account_id, email.id]);
  useEffect(() => { if (autoFocus && thread) box.current?.focus(); }, [autoFocus, thread]);

  async function send(event) {
    event?.preventDefault();
    if (!body.trim() || sending) return;
    setSending(true);
    try {
      const result = await apiFetch(`/email/${email.account_id}/${email.id}/reply`, { method: 'POST', body: { body, all, archive } });
      toast.success(`Reply sent to ${result.sent_to.join(', ')}`);
      onSent?.();
    } catch (problem) {
      toast.error('Could not send that', { description: problem.message });
    } finally {
      setSending(false);
    }
  }

  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  if (!thread) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner className="size-4" /> Reading the conversation…</div>;
  return (
    <div className="grid gap-3">
      <div className="grid max-h-80 gap-2 overflow-y-auto pr-1">
        {thread.thread.map((message, index) => (
          <details key={message.id} open={index >= thread.thread.length - 1} className="rounded-md border border-border bg-muted/30 px-3 py-2">
            <summary className="cursor-pointer text-sm"><span className="font-medium">{message.sent ? 'You' : message.from_name}</span> <span className="text-muted-foreground">{timeAgo(message.at)}</span></summary>
            <div className="mt-2 whitespace-pre-wrap break-words text-sm">{message.text || '(no text)'}</div>
          </details>
        ))}
      </div>
      <form onSubmit={send} className="grid gap-2">
        <Textarea ref={box} value={body} onChange={(event) => setBody(event.target.value)} aria-label="Your reply" placeholder="Write a reply…" rows={4}
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send(event); }} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} /> Reply all</label>
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={archive} onChange={(event) => setArchive(event.target.checked)} /> Archive after sending</label>
          <Button type="submit" size="sm" className="ml-auto" disabled={sending || !body.trim()}><Send aria-hidden="true" /> {sending ? 'Sending…' : 'Send'} <Kbd>⌘↵</Kbd></Button>
        </div>
      </form>
    </div>
  );
}
