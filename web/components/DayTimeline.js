'use client';

import { useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { draggedStart, layoutLanes, resizedBlock, minutesOfLocal, toClock } from '../lib/plan.js';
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
 * `lunch` is the stretch kept clear for lunch when the day has none of its own. With `onMoveBlock`, a block can be dragged up or down
 * (it snaps to five minutes and stays inside the day on view); `onMoveBlock(block, "HH:MM")` is told where it was dropped, and
 * `placement(block, minutes)` says how that spot fares ("ok", "busy": not free time, "overlap": on another block, or "blocked": past midnight): the first
 * three are allowed, and busy or overlap only outline the block in amber with a note; a blocked one shows red and the drop is refused.
 * Overlapping blocks are drawn side by side.
 * With `onResizeBlock`, the top and bottom edge of a block can be dragged to change when it starts or how long it is (the other edge stays);
 * `onResizeBlock(block, { start: "HH:MM", minutes })` is told, and `placement` judges the new span the same way.
 * A locked block (`block.pinned`) shows a lock: a re-run keeps it where it is.
 * `tinted` is the week's look: a block is tinted with its client's color and names the client, a meeting is a hairline outline, and there
 * are no hour labels.
 */
export default function DayTimeline({ events, blocks, start, end, lunch = null, compact = false, tinted = false, onEvent = null, onMoveBlock = null, onResizeBlock = null, placement = null }) {
  const clock12 = useClock();
  const said = useLocalized();
  // The block being dragged: where the pointer began, where it started, and where it would land now.
  const [drag, setDrag] = useState(null);
  const held = useRef(null);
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
  // A drag is the block as a whole ('move') or one of its edges ('top', 'bottom'): where the pointer began, and the block's start and length then.
  const hold = (block, mode = 'move') => (event) => {
    if (event.button > 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { id: block.id, mode, y: event.clientY, start: minutesOfLocal(block.start_local), minutes: block.minutes, moved: false };
  };
  const dragTo = (block) => (event) => {
    const from_ = held.current;
    if (!from_ || from_.id !== block.id) return;
    const delta = ((event.clientY - from_.y) / PIXELS_PER_HOUR) * 60;
    if (!from_.moved && Math.abs(event.clientY - from_.y) < 4) return;
    from_.moved = true;
    const next = from_.mode === 'move' ? { start: draggedStart(from_.start, delta, from_.minutes, { from, to }), minutes: from_.minutes } : resizedBlock(from_.start, from_.minutes, from_.mode, delta, { from, to });
    setDrag({ id: block.id, ...next, how: placement ? placement({ ...block, minutes: next.minutes }, next.start) : 'ok' });
  };
  const drop = (block) => () => {
    const from_ = held.current;
    held.current = null;
    const landed = drag;
    setDrag(null);
    if (!from_?.moved || !landed || (landed.start === from_.start && landed.minutes === from_.minutes)) return;
    if (from_.mode === 'move') onMoveBlock(block, toClock(landed.start));
    else onResizeBlock(block, { start: toClock(landed.start), minutes: landed.minutes });
  };
  // A handle on a block's edge takes the pointer for itself, so the block does not start moving too.
  const edgeHandle = (block, mode) => (
    <span aria-hidden="true" className={cn('group/grip absolute inset-x-0 z-10 flex h-3 cursor-ns-resize touch-none justify-center', mode === 'top' ? 'top-0 items-start' : 'bottom-0 items-end')}
      onPointerDown={(event) => { event.stopPropagation(); hold(block, mode)(event); }} onPointerMove={(event) => { event.stopPropagation(); dragTo(block)(event); }}
      onPointerUp={(event) => { event.stopPropagation(); drop(block)(); }} onPointerCancel={(event) => { event.stopPropagation(); held.current = null; setDrag(null); }}>
      {/* The grip: a small pill on the edge, so it is plain that the edge can be pulled. */}
      {/* A week's block has no room to spare for them, so they show once the pointer is on the block. */}
      <span className={cn('mx-auto my-px block h-1 w-8 rounded-full bg-current transition-opacity group-hover/grip:opacity-100', 'opacity-0 group-hover/block:opacity-40', !tinted && '[@media(hover:none)]:opacity-40')} />
    </span>
  );
  const spot = (index, y, height) => ({ top: y, height, left: `${(lanes[index].lane / lanes[index].lanes) * 100}%`, width: `calc(${100 / lanes[index].lanes}% - 2px)` });

  return (
    <div className="relative" style={{ height: ((to - from) / 60) * PIXELS_PER_HOUR }} role="img" aria-label="The day's calendar and planned work">
      {hours.map((minutes) => (
        <div key={minutes} className="absolute inset-x-0 border-t border-border/60" style={{ top: top(minutes) }}>
          <span className={cn('absolute -top-2 left-0 bg-background pr-1 text-[11px] text-muted-foreground', compact && 'md:hidden', tinted && 'hidden')}>{clock12(toClock(minutes))}</span>
        </div>
      ))}
      <div className={cn('absolute inset-y-0 right-0 left-14', compact && 'md:left-0', tinted && 'left-0')}>
        {ignored.map(({ event, top: y, height }) => (
          // An ignored event takes no room: only a faint outline of its hour is left, under the plan. It is listed above the day to bring back.
          <div key={event.id} aria-hidden="true" className="pointer-events-none absolute inset-x-0 rounded-sm border border-dashed border-border/70" style={{ top: y, height }} />
        ))}
        {items.map((item, index) => {
          if (item.kind === 'event') {
            const { event } = item;
            const className = cn('absolute overflow-hidden rounded-sm border px-1.5 py-0.5 text-left text-xs leading-tight text-muted-foreground', tinted ? 'border-border bg-background' : 'border-transparent bg-muted rounded-md px-2.5 py-1',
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
          const dragging = drag?.id === block.id ? drag : null;
          const style = dragging ? spot(index, top(dragging.start), Math.max(top(dragging.start + dragging.minutes) - top(dragging.start), MIN_HEIGHT)) : spot(index, item.top, item.height);
          const shownStart = dragging ? toClock(dragging.start) : null;
          const shownEnd = dragging ? toClock(Math.min(dragging.start + dragging.minutes, 24 * 60 - 1)) : null;
          const draggable = Boolean(onMoveBlock);
          // A drag that lands somewhere to warn about keeps the warning's colors, not the client's.
          const warned = dragging && dragging.how !== 'ok';
          const tint = tinted && !warned && block.client_color ? { backgroundColor: `color-mix(in oklab, ${block.client_color} 14%, var(--background))` } : null;
          return (
            <div key={item.key} className={cn('absolute overflow-hidden rounded-sm border px-1.5 py-0.5 text-xs leading-tight',
              tinted ? 'group/block border-transparent bg-muted py-1 text-foreground' : 'group/block rounded-md border-transparent bg-accent-soft px-2.5 py-1 text-foreground',
              onMoveBlock && 'cursor-grab touch-none select-none', !tinted && onResizeBlock && item.height >= 32 && 'pt-2.5', dragging && 'z-10 cursor-grabbing shadow-md', dragging?.how === 'blocked' && 'border-destructive bg-destructive/10 text-destructive', (dragging?.how === 'busy' || dragging?.how === 'overlap') && 'border-warning/60 bg-warning-soft text-warning')} style={{ ...style, ...tint }}
            onPointerDown={draggable ? hold(block) : undefined} onPointerMove={draggable ? dragTo(block) : undefined} onPointerUp={draggable ? drop(block) : undefined}
            onPointerCancel={draggable ? () => { held.current = null; setDrag(null); } : undefined}
            title={`${block.title} (${clock12(block.start_local)}–${clock12(block.end_local)})${block.reason ? `: ${said(block.reason)}` : ''}${block.pinned ? '. Locked: a re-run keeps it here' : ''}${draggable ? '. Drag to move it' : ''}${onResizeBlock ? ', or drag its top or bottom edge to change when it starts or ends' : ''}`}>
              {onResizeBlock ? edgeHandle(block, 'top') : null}
              {onResizeBlock ? edgeHandle(block, 'bottom') : null}
              <span className="flex items-start gap-1">
                <span className={cn('min-w-0 flex-1 font-semibold', tinted && (item.height < 52 ? 'line-clamp-1' : 'line-clamp-2'))}>{block.title}</span>
                {block.pinned ? <Lock className="mt-px size-3 shrink-0" aria-label="Locked" /> : null}
              </span>
              {tinted && !dragging && block.client && item.height >= 36 ? <span className="block truncate text-muted-foreground">{block.client_abbreviation || block.client}</span> : null}
              {dragging ? <span className="block opacity-80">{clock12(shownStart)}–{clock12(shownEnd)}{dragging.how === 'overlap' ? ', overlaps another block' : dragging.how === 'busy' ? ', not free time' : dragging.how === 'blocked' ? ', past midnight' : ''}</span> : !tinted && item.height > 36 && lanes[index].lanes === 1 ? <span className={cn('block text-muted-foreground', compact && 'md:hidden')}>{clock12(block.start_local)}–{clock12(block.end_local)}</span> : null}
            </div>
          );
        })}
        {free.map((item) => {
          // Where a block or event sits over it, the label goes to the bottom corner on a solid chip, clear of the block's own title,
          // and a span too short to hold both shows only its outline (the label is in its tooltip).
          const covered = items.some((other) => other.top < item.top + item.height && other.top + other.height > item.top);
          const label = <><span className="font-medium">{item.label}</span>{item.key === 'lunch' ? null : <span>, free</span>}</>;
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
