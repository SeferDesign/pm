'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, Mail, MailOpen, Moon, Trash2 } from 'lucide-react';
import { plural, timeAgo } from '../lib/format.js';
import EmailSnoozeMenu from './EmailSnoozeMenu.js';
import { snoozedUntilText } from './SnoozeMenu.js';
import EmailTaskMenu from './EmailTasks.js';
import EmailThread, { archiveEmail, snoozeEmail, trashEmail } from './EmailThread.js';
import { Button } from '@seferdesign/ui';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';

/** Where the conversation lives and who it is from, as the line under its subject. A snooze that has ended says so. */
export const emailMeta = (email) => [email.woke ? 'Snooze ended' : null, email.from_name, timeAgo(email.at), email.messages > 1 ? plural(email.messages, 'message') : null, email.account].filter(Boolean);

/** The conversation in a window: read it and reply, or archive, delete or snooze it. `onGone` runs when it is archived, answered or snoozed. */
function EmailDialog({ email, onClose, onGone }) {
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  const run = async (work) => { setBusy(true); if (await work(email)) onGone(); else setBusy(false); };
  // Wide and tall on a desktop, so more of the email shows: the subject on top, the conversation taking the height there is, the reply box (wide and
  // short) under it and the actions at the foot. Each message says who it is from, to and copied once opened, so the top does not repeat it.
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="h-[min(92vh,60rem)] max-w-6xl grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden sm:w-[min(94vw,76rem)] [&>*]:min-w-0">
        <div className="grid gap-1 pr-6">
          <DialogTitle>{email.subject}</DialogTitle>
          <DialogDescription className="sr-only">{emailMeta(email).join(' · ')}</DialogDescription>
        </div>
        <EmailThread email={email} autoFocus fill refresh={round} onSent={onGone} />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(archiveEmail)}><Archive aria-hidden="true" /> Archive</Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(trashEmail)} title="Move to Trash: Gmail empties it after 30 days"><Trash2 aria-hidden="true" /> Delete</Button>
            <EmailSnoozeMenu email={email} labeled disabled={busy} onSnooze={(day, at) => run((item) => snoozeEmail(item, day, at))} />
            <EmailTaskMenu email={email} disabled={busy} onLinked={() => setRound((count) => count + 1)} />
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Your inbox's conversations on Needs Me (SDC-246): read from Gmail, never saved. A row opens the conversation (read and reply); Archive takes it
 * out of the inbox at once, and the row goes. Snooze (SDC-255) sets it aside in pm until a day.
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
              <EmailSnoozeMenu email={email} onSnooze={async (day, at) => { if (await snoozeEmail(email, day, at)) leave(email); }} />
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

/**
 * The email you snoozed (SDC-255), under the list, folded away: each says the day it comes back, and Wake now brings it back at once.
 * They are still in your Gmail inbox; only pm sets them aside.
 */
export function SnoozedEmails({ emails }) {
  const router = useRouter();
  const [gone, setGone] = useState([]);
  const keyOf = (email) => `${email.account_id}:${email.id}`;
  const shown = emails.filter((email) => !gone.includes(keyOf(email)));
  if (!shown.length) return null;
  return (
    <details className="group rounded-md border border-border">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-muted-foreground"><Moon className="size-4" aria-hidden="true" /> {plural(shown.length, 'snoozed email')}: back on the day you chose</summary>
      <ul className="task-list">
        {shown.map((email) => (
          <li key={keyOf(email)} className="task-row">
            <Moon className="size-4 shrink-0 text-info" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <span className="task-title">{email.subject}</span>
              <div className="task-meta"><span>Back {snoozedUntilText(email.snoozed_until, email.snoozed_at)}</span><span>{email.from_name}</span><span>{email.account}</span></div>
            </div>
            <div className="task-actions">
              <EmailSnoozeMenu email={email} onSnooze={async (day, at) => { if (await snoozeEmail(email, day, at)) { setGone((keys) => [...keys, keyOf(email)]); router.refresh(); } }} />
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
