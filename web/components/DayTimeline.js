import { clock12, minutesOfLocal, toClock } from '../lib/plan.js';
import { cn } from '../lib/utils.js';

const PIXELS_PER_HOUR = 52;

/**
 * One day laid out by the clock: your calendar events in grey, planned work in colour. `start` and `end` are the working
 * day's edges ("08:30"); an hour of padding on each side shows what happens just outside it. With `onEvent`, events are
 * buttons: clicking one makes the planner ignore it (the calendar itself is never touched). An ignored event is reduced to
 * a faint outline of its time, since it takes no room in the plan.
 */
export default function DayTimeline({ events, blocks, start, end, compact = false, onEvent = null }) {
  const from = Math.max(Math.floor((Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)) - 30) / 60) * 60, 0);
  const to = Math.min(Math.ceil((Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5)) + 30) / 60) * 60, 24 * 60);
  const top = (minutes) => ((Math.min(Math.max(minutes, from), to) - from) / 60) * PIXELS_PER_HOUR;
  const place = (item) => {
    const a = minutesOfLocal(item.start_local);
    const b = item.end_local.slice(0, 10) > item.start_local.slice(0, 10) ? 24 * 60 : minutesOfLocal(item.end_local);
    return { top: top(a), height: Math.max(top(b) - top(a), 14), visible: b > from && a < to };
  };
  const hours = [];
  for (let minutes = from; minutes <= to; minutes += 60) hours.push(minutes);
  return (
    <div className="relative" style={{ height: ((to - from) / 60) * PIXELS_PER_HOUR }} role="img" aria-label="The day's calendar and planned work">
      {hours.map((minutes) => (
        <div key={minutes} className="absolute inset-x-0 border-t border-border/60" style={{ top: top(minutes) }}>
          {compact ? null : <span className="absolute -top-2 left-0 bg-background pr-1 text-[10px] text-muted-foreground">{clock12(toClock(minutes))}</span>}
        </div>
      ))}
      <div className={cn('absolute inset-y-0 right-0', compact ? 'left-0' : 'left-12')}>
        {events.filter((event) => event.ignored && !event.all_day).map((event) => ({ event, ...place(event) })).filter((item) => item.visible).map(({ event, top: y, height }) => (
          // An ignored event takes no room: only a faint outline of its hour is left, under the plan. It is listed above the day to bring back.
          <div key={event.id} aria-hidden="true" className="pointer-events-none absolute inset-x-0 rounded-sm border border-dashed border-border/70" style={{ top: y, height }} />
        ))}
        {events.filter((event) => event.busy && !event.ignored && !event.all_day).map((event) => ({ event, ...place(event) })).filter((item) => item.visible).map(({ event, top: y, height }) => {
          const className = cn('absolute inset-x-0 overflow-hidden rounded-sm border border-border bg-muted px-1.5 py-0.5 text-left text-[11px] leading-tight text-muted-foreground',
            onEvent && 'cursor-pointer hover:border-foreground/40 focus-visible:outline-2');
          const when = `${event.title} (${clock12(event.start_local)}–${clock12(event.end_local)})`;
          return onEvent ? (
            <button key={event.id} type="button" className={className} style={{ top: y, height }} onClick={() => onEvent(event)}
              title={`${when}. Click to have the planner ignore it (your calendar is not changed)`}>
              <span className="font-medium">{event.title}</span>
            </button>
          ) : (
            <div key={event.id} className={className} style={{ top: y, height }} title={when}><span className="font-medium">{event.title}</span></div>
          );
        })}
        {blocks.map((block) => ({ block, ...place(block) })).map(({ block, top: y, height }) => (
          <div key={block.id} className={cn('absolute inset-x-1 overflow-hidden rounded-sm border px-1.5 py-0.5 text-[11px] leading-tight shadow-xs',
            block.on_calendar ? 'border-success/40 bg-success-soft text-success' : 'border-info/40 bg-info-soft text-info')} style={{ top: y, height }}
          title={`${block.title} (${clock12(block.start_local)}–${clock12(block.end_local)})${block.reason ? `: ${block.reason}` : ''}`}>
            <span className="font-medium">{block.title}</span>
            {height > 34 && !compact ? <span className="block opacity-80">{clock12(block.start_local)}–{clock12(block.end_local)}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
