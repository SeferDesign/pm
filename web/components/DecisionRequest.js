'use client';

import { useState, useSyncExternalStore } from 'react';
import { CircleCheck, Clock, Lightbulb, MessageCircleQuestion, Send } from 'lucide-react';
import { Badge, Button, Spinner, Textarea } from '@seferdesign/ui';
import { openQuestion } from '../lib/decision.js';
import { sendThreadMessage } from '../lib/launch.js';
import CaptionedPictures from './CaptionedPictures.js';
import LazyMarkdown from './LazyMarkdown.js';
import Pinned from './DecisionSlots.js';

export { openQuestion };

// The answers sent from here, by thread: { asked, text, state: 'sending' | 'sent' | 'queued' }. Kept outside the cards so one that is
// closed or skipped while its answer is on the way does not come back asking again (SDC-306).
const answers = new Map();
const listeners = new Set();
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
function remember(id, value) {
  if (value) answers.set(id, value);
  else answers.delete(id);
  listeners.forEach((listener) => listener());
}

/** How long "Answer sent" stays on a card before Decide moves on. */
const confirmMs = 1200;

const states = {
  sending: { Icon: Spinner, text: 'Sending your answer…' },
  sent: { Icon: CircleCheck, text: 'Answer sent. The agent is working on it.', color: 'text-success' },
  queued: { Icon: Clock, text: 'Answer queued. It goes when the Mac helper picks it up.' }
};

/** What the card shows instead of the question once you have answered it: what you said, and where it is. */
function Answered({ answer }) {
  const { Icon, text, color = 'text-muted-foreground' } = states[answer.state];
  return (
    <section className="grid min-w-0 gap-2 rounded-lg border border-border bg-card p-3 text-card-foreground" aria-label="Your answer" data-testid="decision-answered">
      <p className="flex items-center gap-2 text-sm font-medium" role="status"><Icon className={`size-4 shrink-0 ${color}`} aria-hidden="true" />{text}</p>
      <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">{answer.text}</p>
    </section>
  );
}

/**
 * What an agent asked, as a card to decide from (SDC-303): the question, what it wrote about it, its screenshots, a button per choice it
 * offered (the recommended one marked; `pick` is the AI's when the agent marked none) and a box for any other answer. The answer goes to the thread as a message, and the card says it is
 * on its way the moment you choose (SDC-306). `onAnswered` runs once it has gone, after a moment to see that. `pinned` puts the choices and the
 * box with what Decide keeps on screen (`DecisionSlots.js`). `deciding` (in Decide) makes the question the
 * card's heading, with the recommended choice filled.
 */
export default function DecisionRequest({ taskId, thread, onAnswered, named = false, pick = null, deciding = false, pinned = false, keyed = false }) {
  const question = openQuestion(thread);
  const [text, setText] = useState('');
  const mine = useSyncExternalStore(subscribe, () => answers.get(thread.id) || null, () => null);
  const asked = question ? JSON.stringify([question.title, question.body]) : null;
  // A new question from the same thread is asked as usual; once pm has dropped the answered one, the note stays while the agent works.
  if (mine && (question ? mine.asked === asked : thread.status === 'working')) return <Answered answer={mine} />;
  if (!question) return null;

  async function answer(reply) {
    const entry = { asked, text: reply };
    remember(thread.id, { ...entry, state: 'sending' });
    const outcome = await sendThreadMessage({ taskId, threadId: thread.thread_id, text: reply, label: thread.title });
    // Not sent: the question is back, with anything you typed still in the box.
    if (!outcome) { remember(thread.id, null); return; }
    remember(thread.id, { ...entry, state: outcome });
    setText('');
    if (onAnswered) setTimeout(onAnswered, confirmMs);
  }

  const preferred = Math.max(question.options?.findIndex((option) => option.recommended || pick?.choice === option.label) ?? 0, 0);

  const replies = (
    <div className={deciding ? 'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2' : 'contents'}>
      {question.options?.length ? (
        <ul className="grid gap-2" aria-label="Choices">
          {question.options.map((option, index) => {
            const ai = pick?.choice === option.label;
            // Beside Needs Me's list the choices have keys (NeedsLayout): Return takes the filled one, the others their number.
            const filled = keyed && index === preferred;
            return (
              <li key={option.label}>
                <Button type="button" data-decision-choice="" {...((option.recommended || ai) && { 'data-recommended': '' })} variant={filled ? 'default' : deciding ? 'secondary' : 'outline'} data-key={keyed ? (filled ? 'Enter' : String(index + 1)) : undefined} onClick={() => answer(`${index + 1}. ${option.label}`)}
                  className="relative h-full w-full flex-col items-start justify-start gap-0.5 whitespace-normal py-2 pr-10 text-left">
                  <span className="font-medium">{option.label}{option.recommended ? ' (recommended)' : ai ? ' (AI recommends)' : ''}</span>
                  {option.detail ? <span className="text-xs font-normal opacity-80">{option.detail}</span> : null}
                  {keyed ? <kbd aria-hidden="true" className="absolute right-3 top-2.5 font-sans text-xs font-normal opacity-70">{filled ? '↩' : index + 1}</kbd> : null}
                  {ai && pick.reason ? <span className="flex items-start gap-1 text-xs font-normal opacity-80"><Lightbulb className="mt-0.5 size-3 shrink-0" aria-hidden="true" />{pick.reason}</span> : null}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) answer(text.trim()); }}>
        <div className="relative min-w-0 flex-1">
        <Textarea value={text} rows={deciding ? 1 : 2} data-reply={keyed ? '' : undefined} className={`min-h-0 min-w-0 bg-background ${keyed ? 'pr-8' : ''}`} aria-label={question.options?.length ? 'Something else' : 'Your answer'}
          placeholder={keyed ? 'Reply…' : question.options?.length ? 'Something else…' : 'Your answer…'} onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (text.trim()) answer(text.trim()); } if (keyed && event.key === 'Escape') event.currentTarget.blur(); }} />
        {keyed && !text ? <kbd aria-hidden="true" className="pointer-events-none absolute right-3 top-2.5 font-sans text-xs text-subtle-foreground">R</kbd> : null}
        </div>
        {keyed && !text.trim() ? null : <Button type="submit" variant="outline" disabled={!text.trim()}><Send aria-hidden="true" /> Send</Button>}
      </form>
    </div>
  );

  return (
    <section className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 ${deciding ? '' : 'rounded-lg border border-border bg-card p-3 text-card-foreground'}`} aria-label="The agent asks" data-testid="decision-request">
      <div className="grid gap-1.5">
        {deciding ? null : <Badge variant="warning" className="w-fit gap-1 px-1.5 py-0 text-[11px]"><MessageCircleQuestion className="size-3" aria-hidden="true" />Asked you</Badge>}
        {named && thread.title ? <span className="text-xs text-muted-foreground">{thread.title}</span> : null}
        {question.title ? <h3 className={deciding ? 'text-2xl font-semibold leading-tight' : 'text-base font-semibold leading-snug'}>{question.title}</h3> : null}
      </div>
      {question.body ? <div className={deciding ? 'text-sm' : 'max-h-60 overflow-auto text-sm sm:max-h-[45vh]'}><LazyMarkdown taskChips={false}>{question.body}</LazyMarkdown></div> : null}
      {question.images?.length ? <div data-image-gallery=""><CaptionedPictures pictures={question.images} /></div> : null}
      {pinned ? <Pinned slot="choices">{replies}</Pinned> : replies}
    </section>
  );
}
