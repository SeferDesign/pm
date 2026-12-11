'use client';

import { layoutLanes, minutesOfLocal, toClock } from '../lib/plan.js';
import { useClock, useLocalized } from './LocaleProvider.js';
import { cn } from '../lib/utils.js';

const PIXELS_PER_HOUR = 56;
const MIN_HEIGHT = 20;

/**
 * One day laid out by the clock: your calendar events in grey, planned work in colour; anything that overlaps sits side by
 * side. `start` and `end` are the working day's edges ("08:30"); an hour of padding on each side shows what happens just
 * outside it. With `onEvent`, events are buttons: clicking one makes the planner ignore it (the calendar itself is never
 * touched). An ignored event is reduced to a faint outline of its time, since it takes no room in the plan. `compact` is for
 * a narrow column beside others (a week on a wide screen): the hour labels go, and come back when the column is full width.
 * Events marked Free are drawn as a dashed outline over the plan: they are not booked time, so work goes over them.
 * `lunch` is the stretch kept clear for lunch when the day has none of its own.
 */
export default function DayTimeline({ events, blocks, start, end, lunch = null, compact = false, onEvent = null }) {
  const clock12 = useClock();
  const said = useLocalized();
  const from = Math.max(Math.floor((Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)) - 30) / 60) * 60, 0);
  const to = Math.min(Math.ceil((Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5)) + 30) / 60) * 60, 24 * 60);
  const top = (minutes) => ((Math.min(Math.max(minutes, from), to) - from) / 60) * PIXELS_PER_HOUR;
  const place = (item) => {
    const a = minutesOfLocal(item.start_local);
    const b = item.end_local.slice(0, 10) > item.start_local.slice(0, 10) ? 24 * 60 : minutesOfLocal(item.end_local);
    return { top: top(a), height: Math.max(top(b) - top(a), MIN_HEIGHT), visible: b > from && a < to };
  };
  const hours = [];
  for (let minutes = from; minutes <= to; minutes += 60) hours.push(minutes);

  const ignored = events.filter((event) => event.ignored && !event.all_day).map((event) => ({ event, ...place(event) })).filter((item) => item.visible);
  const free = [
    ...events.filter((event) => event.free && !event.ignored && !event.all_day).map((event) => ({ key: `f${event.id}`, label: event.title, hint: 'marked free on your calendar, so work can be booked over it', start: event.start_local, end: event.end_local, ...place(event) })),
    ...(lunch ? [{ key: 'lunch', label: 'Lunch', hint: 'kept clear because nothing on your calendar says lunch', start: lunch.start_local, end: lunch.end_local, ...place(lunch) }] : [])
  ].filter((item) => item.visible);
  const items = [
    ...events.filter((event) => event.busy && !event.ignored && !event.all_day).map((event) => ({ kind: 'event', key: `e${event.id}`, event, ...place(event) })),
    ...blocks.map((block) => ({ kind: 'block', key: `b${block.id}`, block, ...place(block) }))
  ].filter((item) => item.kind === 'block' || item.visible);
  const lanes = layoutLanes(items.map((item) => ({ top: item.top, bottom: item.top + item.height })));
  const spot = (index, y, height) => ({ top: y, height, left: `${(lanes[index].lane / lanes[index].lanes) * 100}%`, width: `calc(${100 / lanes[index].lanes}% - 2px)` });

  return (
    <div className="relative" style={{ height: ((to - from) / 60) * PIXELS_PER_HOUR }} role="img" aria-label="The day's calendar and planned work">
      {hours.map((minutes) => (
        <div key={minutes} className="absolute inset-x-0 border-t border-border/60" style={{ top: top(minutes) }}>
          <span className={cn('absolute -top-2 left-0 bg-background pr-1 text-[11px] text-muted-foreground', compact && 'md:hidden')}>{clock12(toClock(minutes))}</span>
        </div>
      ))}
      <div className={cn('absolute inset-y-0 right-0 left-14', compact && 'md:left-0')}>
        {ignored.map(({ event, top: y, height }) => (
          // An ignored event takes no room: only a faint outline of its hour is left, under the plan. It is listed above the day to bring back.
          <div key={event.id} aria-hidden="true" className="pointer-events-none absolute inset-x-0 rounded-sm border border-dashed border-border/70" style={{ top: y, height }} />
        ))}
        {items.map((item, index) => {
          if (item.kind === 'event') {
            const { event } = item;
            const className = cn('absolute overflow-hidden rounded-sm border border-muted-foreground/30 bg-muted px-1.5 py-0.5 text-left text-xs leading-tight text-muted-foreground',
              onEvent && 'cursor-pointer hover:border-foreground/50 focus-visible:outline-2');
            const when = `${event.title} (${clock12(event.start_local)}–${clock12(event.end_local)})`;
            const style = spot(index, item.top, item.height);
            return onEvent ? (
              <button key={item.key} type="button" className={className} style={style} onClick={() => onEvent(event)}
                title={`${when}. Click to ignore it (your calendar is not changed)`}>
                <span className="font-medium">{event.title}</span>
              </button>
            ) : (
              <div key={item.key} className={className} style={style} title={when}><span className="font-medium">{event.title}</span></div>
            );
          }
          const { block } = item;
          return (
            <div key={item.key} className={cn('absolute overflow-hidden rounded-sm border px-1.5 py-0.5 text-xs leading-tight shadow-xs',
              block.on_calendar ? 'border-success/40 bg-success-soft text-success' : 'border-info/40 bg-info-soft text-info')} style={spot(index, item.top, item.height)}
            title={`${block.title} (${clock12(block.start_local)}–${clock12(block.end_local)})${block.reason ? `: ${said(block.reason)}` : ''}`}>
              <span className="font-medium">{block.title}</span>
              {item.height > 36 && lanes[index].lanes === 1 ? <span className={cn('block opacity-80', compact && 'md:hidden')}>{clock12(block.start_local)}–{clock12(block.end_local)}</span> : null}
            </div>
          );
        })}
        {free.map((item) => {
          // Where a block or event sits over it, the label goes to the bottom corner on a solid chip, clear of the block's own title,
          // and a span too short to hold both shows only its outline (the label is in its tooltip).
          const covered = items.some((other) => other.top < item.top + item.height && other.top + other.height > item.top);
          const label = <><span className="font-medium">{item.label}</span>{item.key === 'lunch' ? null : <span> · Free</span>}</>;
          return (
            // Not booked time: an outline over the plan, so it shows even where work is booked over it, and never pushes a block aside.
            <div key={item.key} className={cn('pointer-events-none absolute inset-x-0 overflow-hidden rounded-sm border border-dashed border-muted-foreground/50 text-right text-xs leading-tight text-muted-foreground', covered ? 'flex items-end justify-end' : 'px-1.5 py-0.5')}
              style={{ top: item.top, height: item.height }} title={`${item.label} (${clock12(item.start)}–${clock12(item.end)}): ${item.hint}`}>
              {covered ? (item.height >= 40 ? <span className="m-0.5 max-w-full truncate rounded-sm bg-background/90 px-1">{label}</span> : null) : label}
            </div>
          );
        })}
      </div>
    </div>
  );
}
