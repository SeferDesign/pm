'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { cancelRead, registerReplyViewer } from '../lib/launch.js';
import { appLink } from '../lib/format.js';
import { Button } from '@seferdesign/ui';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import LazyMarkdown from './LazyMarkdown.js';

/**
 * What an agent said: in answer to a message, when its toast's Read is pressed (`sendThreadMessage`), or the last thing it said in a thread, read on
 * demand from a task's page (`readLastMessage`, which shows that it is loading, then the message or why it could not be read). Mounted once.
 */
export default function ThreadReplyViewer() {
  const [shown, setShown] = useState(null);
  useEffect(() => registerReplyViewer(setShown), []);
  const waiting = shown?.status === 'waiting';
  const title = shown?.last ? 'The agent\'s last message' : waiting ? 'The agent is waiting for your answer' : 'The agent replied';
  return (
    <Dialog open={Boolean(shown)} onOpenChange={(open) => { if (!open) { cancelRead(); setShown(null); } }}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{shown?.label || 'Its last message in the thread.'}</DialogDescription>
        <div className="max-h-[60vh] min-h-24 overflow-auto rounded-md border border-border bg-muted/30 p-3 text-sm" aria-live="polite" data-testid="thread-reply">
          {shown?.loading ? (
            <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Reading the thread…</p>
          ) : shown?.error ? (
            <p className="text-destructive" role="alert">{shown.error}</p>
          ) : shown?.last && !shown.reply ? (
            <p className="text-muted-foreground">The agent has not said anything in this thread yet.</p>
          ) : (
            <LazyMarkdown taskChips={false}>{shown?.reply || ''}</LazyMarkdown>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
          {shown?.link ? (
            <Button asChild variant="outline" size="sm">
              <a href={appLink(shown.link)} title="Open the thread in T3 Code"><ExternalLink aria-hidden="true" />Open thread</a>
            </Button>
          ) : null}
          <Button type="button" onClick={() => { cancelRead(); setShown(null); }}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
