'use client';

import { useRouter } from 'next/navigation';
import { cn } from '@seferdesign/ui';
import BirthdayStrip from './BirthdayStrip.js';
import { EventCell } from './CombinedDay.js';
import { AddDue, MoveOverdue } from './DaySections.js';
import { useNowLocal } from './EventList.js';
import TaskList from './TaskList.js';
import ProjectTargets from './ProjectTargets.js';
import { isBirthday } from '../lib/birthday.js';
import { planTask, useTaskDrop } from '../lib/drag.js';
import { shortDay } from '../lib/format.js';
import { listedDay } from '../lib/schedule.js';

/**
 * One day of Upcoming: its name and date, its tasks, and its events beside them (above them where the page is narrow).
 * `group` is one of `upcomingGroups`, with `events` and `targets`; a group of several days says each event's date.
 */
export default function UpcomingDay({ group, today, links, add = false, withEvents = true }) {
  const router = useRouter();
  const now = useNowLocal();
  const { day, title, items, events, targets } = group;
  const late = group.key === 'overdue' && items.length ? items : null;
  const drop = useTaskDrop(day ? (task) => planTask(task, day, () => router.refresh()) : null);
  const birthdays = events.filter(isBirthday);
  const listed = events.filter((event) => !isBirthday(event));
  return (
    <section {...drop} aria-label={title}
      className={cn('drop-target group/day grid border-t border-border', withEvents ? '@2xl:grid-cols-[7.5rem_minmax(0,1fr)_16.25rem] @4xl:grid-cols-[7.5rem_minmax(0,1fr)_21rem]' : '@2xl:grid-cols-[7.5rem_minmax(0,1fr)]')}>
      <div className="relative flex items-start justify-between gap-2 pt-3 @max-2xl:-order-2 @2xl:block @2xl:pb-2">
        <h2 className={cn('text-sm font-semibold', group.key === 'overdue' && 'text-danger')}>
          {title}
          {day ? <span className="block text-xs font-normal text-muted-foreground">{shortDay(day)}</span> : null}
        </h2>
        {late ? <span className="@2xl:-ml-2.5 @2xl:block"><MoveOverdue tasks={late} /></span> : add && day ? (
          <span className="@2xl:absolute @2xl:right-1 @2xl:top-2 @2xl:opacity-0 @2xl:group-focus-within/day:opacity-100 @2xl:group-hover/day:opacity-100"><AddDue day={day} title={title} /></span>
        ) : null}
      </div>
      <div className="min-w-0 py-1.5">
        {targets.length ? <ProjectTargets projects={targets} today={today} /> : null}
        {items.length ? <TaskList tasks={items} links={links} limit={group.key === 'overdue' ? 5 : 0} day={day} /> : null}
      </div>
      {withEvents ? (
        <div className={cn('grid min-w-0 content-start gap-1.5 py-2.5 @max-2xl:-order-1 @max-2xl:pb-0 @2xl:border-l @2xl:border-border @2xl:pl-6', !events.length && '@max-2xl:hidden')}>
          {birthdays.length ? <BirthdayStrip events={birthdays} today={day ? undefined : today} /> : null}
          {listed.map((event) => {
            const on = day ?? listedDay(event, today);
            return <EventCell key={`${event.key}-${on}`} event={event} day={on} now={now} date={day ? null : shortDay(on)} />;
          })}
        </div>
      ) : null}
    </section>
  );
}
