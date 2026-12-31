'use client';

import { useRouter } from 'next/navigation';
import { cn } from '@seferdesign/ui';
import BirthdayStrip from './BirthdayStrip.js';
import { TimeLine } from './CombinedDay.js';
import { AddDue, MoveOverdue } from './DaySections.js';
import { useNowLocal } from './EventList.js';
import TaskList from './TaskList.js';
import ProjectTargets from './ProjectTargets.js';
import { isBirthday } from '../lib/birthday.js';
import { planTask, useTaskDrop } from '../lib/drag.js';
import { shortDay } from '../lib/format.js';
import { listedDay } from '../lib/schedule.js';

/**
 * One day of Upcoming: its name and date as a heading, its tasks, then each event as a line.
 * `group` is one of `upcomingGroups`, with `events` and `targets`; a group of several days says each event's date.
 */
export default function UpcomingDay({ group, today, links, add = false, withEvents = true }) {
  const router = useRouter();
  const now = useNowLocal()?.slice(0, 16) ?? null;
  const { day, title, items, events, targets } = group;
  const late = group.key === 'overdue' && items.length ? items : null;
  const drop = useTaskDrop(day ? (task) => planTask(task, day, () => router.refresh()) : null);
  const birthdays = events.filter(isBirthday);
  const listed = events.filter((event) => !isBirthday(event));
  return (
    <section {...drop} aria-label={title} className="drop-target group/day grid content-start gap-1 pb-4">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 className={cn('text-[0.78125rem] font-semibold', group.key === 'overdue' ? 'text-danger' : 'text-muted-foreground')}>
          {title}
          {day ? <span className="ml-2 font-normal">{shortDay(day)}</span> : null}
        </h2>
        {late ? <span className="-mr-3"><MoveOverdue tasks={late} /></span> : add && day ? (
          <span className="[@media(hover:hover)]:opacity-0 group-focus-within/day:opacity-100 group-hover/day:opacity-100"><AddDue day={day} title={title} /></span>
        ) : null}
      </div>
      {withEvents && birthdays.length ? <BirthdayStrip events={birthdays} today={day ? undefined : today} /> : null}
      {targets.length ? <ProjectTargets projects={targets} today={today} /> : null}
      {items.length ? <TaskList tasks={items} links={links} limit={group.key === 'overdue' ? 5 : 0} day={day} /> : null}
      {withEvents ? listed.map((event) => {
        const on = day ?? listedDay(event, today);
        return <TimeLine key={`${event.key}-${on}`} row={{ kind: 'event', event }} day={on} now={now} date={day ? null : shortDay(on)} />;
      }) : null}
    </section>
  );
}
