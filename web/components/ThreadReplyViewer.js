'use client';

import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { registerReplyViewer } from '../lib/launch.js';
import { appLink } from '../lib/format.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import LazyMarkdown from './LazyMarkdown.js';

/** What an agent said in answer to a message, shown when its toast's Read is pressed. Mounted once; `sendThreadMessage` (lib/launch.js) opens it. */
export default function ThreadReplyViewer() {
  const [shown, setShown] = useState(null);
  useEffect(() => registerReplyViewer(setShown), []);
  const waiting = shown?.status === 'waiting';
  return (
    <Dialog open={Boolean(shown)} onOpenChange={(open) => { if (!open) setShown(null); }}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{waiting ? 'The agent is waiting for your answer' : 'The agent replied'}</DialogTitle>
        <DialogDescription>{shown?.label || 'Its last message in the thread.'}</DialogDescription>
        <div className="max-h-[60vh] overflow-auto rounded-md border border-border bg-muted/30 p-3 text-sm">
          <LazyMarkdown taskChips={false}>{shown?.reply || ''}</LazyMarkdown>
        </div>
        <div className="flex items-center justify-end gap-2">
          {shown?.link ? (
            <Button asChild variant="outline" size="sm">
              <a href={appLink(shown.link)} title="Open the thread in T3 Code"><ExternalLink aria-hidden="true" />Open thread</a>
            </Button>
          ) : null}
          <Button type="button" onClick={() => setShown(null)}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
