'use client';

import { MessageSquareText } from 'lucide-react';
import { readLastMessage } from '../lib/launch.js';
import { Button } from '@seferdesign/ui';

/**
 * A button that shows the last thing the agent said in a thread. pm agent reads it from T3 Code on your Mac when you press it, and nothing
 * is kept: it works for a thread that is done too. The answer opens in the reply viewer (ThreadReplyViewer).
 */
export default function ThreadLastMessage({ taskId, threadId, label, link, text, className = 'size-8 shrink-0 text-muted-foreground' }) {
  return (
    <Button type="button" variant="ghost" size={text ? 'sm' : 'icon'} className={className} onClick={() => readLastMessage({ taskId, threadId, label, link })} title="Read the agent's last message" aria-label="Read the agent's last message">
      {text || <MessageSquareText aria-hidden="true" />}
    </Button>
  );
}
