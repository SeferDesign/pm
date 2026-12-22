'use client';

import { useState } from 'react';
import { MessageCircleQuestion, Send } from 'lucide-react';
import { Badge, Button, Textarea } from '@seferdesign/ui';
import { sendThreadMessage } from '../lib/launch.js';
import CaptionedPictures from './CaptionedPictures.js';
import LazyMarkdown from './LazyMarkdown.js';

/** The question a thread is waiting on, if it is: one that is working or done asks nothing. */
export const openQuestion = (thread) => (thread.question && thread.thread_id && !['working', 'settled'].includes(thread.status) ? thread.question : null);

/**
 * What an agent asked, as a card to decide from (SDC-303): the question, what it wrote about it, its screenshots, a button per choice it
 * offered (the recommended one filled) and a box for any other answer. The answer goes to the thread as a message.
 */
export default function DecisionRequest({ taskId, thread, onAnswered, named = false }) {
  const question = openQuestion(thread);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // The question that was answered from here: it goes at once, without waiting for `pm agent` to say so.
  const [answered, setAnswered] = useState(null);
  if (!question) return null;
  const asked = JSON.stringify([question.title, question.body]);
  if (answered === asked) return <p className="text-sm text-muted-foreground" role="status">Answer sent to the agent.</p>;

  async function answer(reply) {
    setBusy(true);
    const sent = await sendThreadMessage({ taskId, threadId: thread.thread_id, text: reply, label: thread.title });
    setBusy(false);
    if (!sent) return;
    setAnswered(asked);
    setText('');
    onAnswered?.();
  }

  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-border bg-card p-3 text-card-foreground" aria-label="The agent asks" data-testid="decision-request">
      <div className="grid gap-1.5">
        <Badge variant="warning" className="w-fit gap-1 px-1.5 py-0 text-[11px]"><MessageCircleQuestion className="size-3" aria-hidden="true" />Asked you</Badge>
        {named && thread.title ? <span className="text-xs text-muted-foreground">{thread.title}</span> : null}
        {question.title ? <h3 className="text-base font-semibold leading-snug">{question.title}</h3> : null}
      </div>
      {question.body ? <div className="max-h-60 overflow-auto text-sm"><LazyMarkdown taskChips={false}>{question.body}</LazyMarkdown></div> : null}
      {question.images?.length ? <div data-image-gallery=""><CaptionedPictures pictures={question.images} /></div> : null}
      {question.options?.length ? (
        <ul className="grid gap-2" aria-label="Choices">
          {question.options.map((option, index) => (
            <li key={option.label}>
              <Button type="button" data-decision-choice="" variant={option.recommended ? 'default' : 'outline'} disabled={busy} onClick={() => answer(`${index + 1}. ${option.label}`)}
                className="relative h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2 pr-10 text-left">
                <span className="font-medium">{option.label}{option.recommended ? ' · Recommended' : ''}</span>
                {option.detail ? <span className="text-xs font-normal opacity-80">{option.detail}</span> : null}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) answer(text.trim()); }}>
        <Textarea value={text} rows={2} className="min-h-0 min-w-0 flex-1" aria-label={question.options?.length ? 'Something else' : 'Your answer'}
          placeholder={question.options?.length ? 'Something else…' : 'Your answer…'} onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (text.trim()) answer(text.trim()); } }} />
        <Button type="submit" variant="outline" disabled={busy || !text.trim()}><Send aria-hidden="true" /> Send</Button>
      </form>
    </section>
  );
}
