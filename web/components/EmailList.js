'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, Mail, MailOpen, Trash2 } from 'lucide-react';
import { timeAgo } from '../lib/format.js';
import EmailThread, { archiveEmail, trashEmail } from './EmailThread.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';

/** Where the conversation lives and who it is from, as the line under its subject. */
export const emailMeta = (email) => [email.from_name, timeAgo(email.at), email.account].filter(Boolean);

/** The conversation in a window: read it and reply. Archive is in its header. `onGone` runs when it is archived or answered. */
function EmailDialog({ email, onClose, onGone }) {
  const [busy, setBusy] = useState(false);
  const run = async (work) => { setBusy(true); if (await work(email)) onGone(); else setBusy(false); };
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <div className="grid gap-1 pr-6">
          <DialogTitle>{email.subject}</DialogTitle>
          <DialogDescription>{emailMeta(email).join(' · ')}</DialogDescription>
        </div>
        <EmailThread email={email} autoFocus onSent={onGone} />
        <div className="flex justify-between border-t border-border pt-3">
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(archiveEmail)}><Archive aria-hidden="true" /> Archive</Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(trashEmail)} title="Move to Trash: Gmail empties it after 30 days"><Trash2 aria-hidden="true" /> Delete</Button>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Your inbox's conversations on Needs Me (SDC-246): read from Gmail, never saved. A row opens the conversation (read and reply); Archive takes it
 * out of the inbox at once, and the row goes.
 */
export default function EmailList({ emails }) {
  const router = useRouter();
  const [gone, setGone] = useState([]);
  const [open, setOpen] = useState(null);
  const keyOf = (email) => `${email.account_id}:${email.id}`;
  const leave = (email) => { setGone((keys) => [...keys, keyOf(email)]); setOpen(null); router.refresh(); };
  return (
    <>
      <ul className="task-list">
        {emails.filter((email) => !gone.includes(keyOf(email))).map((email) => (
          <li key={keyOf(email)} className="task-row">
            {email.unread ? <Mail className="size-4 shrink-0 text-info" aria-label="Unread" /> : <MailOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
              <button type="button" onClick={() => setOpen(email)} className={`task-title text-left hover:underline ${email.unread ? 'font-semibold' : ''}`}>{email.subject}</button>
              {email.snippet ? <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">{email.snippet}</p> : null}
              <div className="task-meta">{emailMeta(email).map((part) => <span key={part}>{part}</span>)}</div>
            </div>
            <div className="task-actions">
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`Archive ${email.subject}`} title="Archive"
                onClick={async () => { if (await archiveEmail(email)) leave(email); }}><Archive className="text-muted-foreground" aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`Delete ${email.subject}`} title="Delete: move to Trash"
                onClick={async () => { if (await trashEmail(email)) leave(email); }}><Trash2 className="text-muted-foreground" aria-hidden="true" /></Button>
            </div>
          </li>
        ))}
      </ul>
      {open ? <EmailDialog email={open} onClose={() => setOpen(null)} onGone={() => leave(open)} /> : null}
    </>
  );
}
