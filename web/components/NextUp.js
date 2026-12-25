'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CalendarDays, NotebookPen, Play, Video } from 'lucide-react';
import { Button, ColorDot } from '@seferdesign/ui';
import { clientColor, linkTarget, nowLocal } from '../lib/format.js';
import { meetingNoteHref } from '../lib/meeting-events.js';
import { minutesOfLocal } from '../lib/plan.js';
import { useClock } from './LocaleProvider.js';
import { useTaskChange } from './TaskList.js';

// A meeting this close (in minutes) comes before the next task.
const soon = 60;

function NextTask({ task }) {
  const { current, change } = useTaskChange(task);
  return (
    <>
      <ColorDot color={clientColor(current)} />
      <Link href={`/tasks/${current.id}`} className="min-w-0 truncate font-medium hover:underline">{current.title}</Link>
      {current.state === 'active' ? null : <Button type="button" size="sm" variant="outline" onClick={() => change({ status: 'in_progress' })}><Play aria-hidden="true" /> Start</Button>}
    </>
  );
}

function NextEvent({ event, day }) {
  const clock = useClock();
  return (
    <>
      <CalendarDays className="size-4 shrink-0" style={{ color: event.color || undefined }} aria-hidden="true" />
      <span className="min-w-0 truncate font-medium">{event.title}</span>
      <span className="text-muted-foreground tabular-nums">{clock(event.start_local)}</span>
      <Button asChild size="sm" variant="outline">
        {event.video_url
          ? <a href={event.video_url} {...linkTarget(event.video_url)}><Video aria-hidden="true" /> Join</a>
          : <Link href={meetingNoteHref(event, day)}><NotebookPen aria-hidden="true" /> Note</Link>}
      </Button>
    </>
  );
}

/**
 * The next thing today, above the list: a meeting that is on or starts within the hour, else the first of the day's tasks
 * (`task`, already in the list's order), else the day's next meeting. `events` are today's timed events.
 */
export default function NextUp({ task = null, events = [], day }) {
  // The time is read in the browser: the server's clock is not yours.
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(nowLocal());
    const timer = setInterval(() => setNow(nowLocal()), 30_000);
    return () => clearInterval(timer);
  }, []);
  if (!now) return null;
  const event = events.find((item) => item.end_local > now);
  const close = event && (event.start_local <= now || minutesOfLocal(event.start_local) - minutesOfLocal(now) <= soon);
  const next = close ? <NextEvent event={event} day={day} /> : task ? <NextTask key={`${task.id}-${task.updated_at}`} task={task} /> : event ? <NextEvent event={event} day={day} /> : null;
  if (!next) return null;
  return (
    <section aria-label="Next up" className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm">
      <span className="text-muted-foreground">Next</span>
      {next}
    </section>
  );
}
