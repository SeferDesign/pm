'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Bot, Check, ChevronDown, CircleDot, Clock, Hourglass, MoonStar, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { aiItems, axisOf, cutAt, overnightList, ownItems, placed, stateWords } from '../lib/day-timeline.js';
import { draggedStart, toClock } from '../lib/plan.js';
import { useClock } from './LocaleProvider.js';
import { cn } from '../lib/utils.js';

const stateLooks = {
  running: ['border-primary bg-selected', CircleDot],
  waiting: ['border-warning bg-muted', Hourglass],
  ran: ['border-border bg-muted text-muted-foreground', Check],
  failed: ['border-danger bg-muted', TriangleAlert],
  scheduled: ['border-dashed border-border', Clock]
};
const row = 2.75;
/** Rem an hour takes across, at least: a half-hour block still holds two short lines. A longer day scrolls. */
const hourAcross = 14;
const bar = 'absolute flex min-w-0 items-center gap-1.5 overflow-hidden rounded-md border px-2 text-xs';

/** Where a bar sits: across on a wide screen, down on a narrow one. */
const across = (item) => ({ left: `${item.offset * 100}%`, width: `${item.size * 100}%`, top: `${item.lane * row}rem`, height: `${row - 0.25}rem` });
const down = (item) => ({ top: `${item.offset * 100}%`, height: `${item.size * 100}%`, left: `${(item.lane / item.lanes) * 100}%`, width: `calc(${100 / item.lanes}% - 0.25rem)` });

function AiBar({ item, style, time, vertical }) {
  const [look, Icon] = stateLooks[item.state] || stateLooks.ran;
  const words = `${stateWords[item.state]}${item.state === 'scheduled' ? ` ${time(item.start)}` : ''}`;
  return (
    <Link href={`/tasks/${item.task_id}`} className={cn(bar, look, 'hover:bg-hover')} style={style} title={`${item.title}. AI, ${item.label}. ${words}`} aria-label={`${item.title}, AI, ${item.label}, ${words}`}>
      {/* Only the one track needs telling apart: narrow, the agents have a column. */}
      {vertical ? null : <Bot className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
      {item.state === 'ran' && !vertical ? null : <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
      {item.overnight ? <MoonStar className="size-3.5 shrink-0" aria-hidden="true" /> : null}
      <span className="line-clamp-2 leading-tight break-words">{item.title}</span>
    </Link>
  );
}

/** A plan block or an event. A block of a plan that is not booked can be dragged, or moved with the arrow keys. */
function OwnBar({ item, style, onMove, vertical, length }) {
  const held = useRef(null);
  const [shift, setShift] = useState(0);
  if (item.kind !== 'block') return <div className={cn(bar, 'border-border bg-card text-muted-foreground')} style={style} title={item.title}><span className="line-clamp-2 leading-tight break-words">{item.title}</span></div>;
  const size = item.end - item.start;
  const landing = (event) => {
    const track = event.currentTarget.parentElement.getBoundingClientRect();
    const moved = vertical ? (event.clientY - held.current.at) / track.height : (event.clientX - held.current.at) / track.width;
    return draggedStart(item.start, moved * length, size);
  };
  const nudged = onMove ? {
    onPointerDown: (event) => { if (event.button > 0) return; event.currentTarget.setPointerCapture(event.pointerId); held.current = { at: vertical ? event.clientY : event.clientX }; },
    onPointerMove: (event) => { if (held.current) setShift((landing(event) - item.start) / length); },
    onPointerUp: (event) => {
      if (!held.current) return;
      const to = landing(event);
      held.current = null;
      setShift(0);
      if (to !== item.start) onMove(item.block, to);
    },
    onKeyDown: (event) => {
      const by = { [vertical ? 'ArrowUp' : 'ArrowLeft']: -5, [vertical ? 'ArrowDown' : 'ArrowRight']: 5 }[event.key];
      if (!by) return;
      event.preventDefault();
      onMove(item.block, draggedStart(item.start, by, size));
    }
  } : {};
  const moved = shift ? { transform: vertical ? undefined : `translateX(${(shift / item.size) * 100}%)`, ...(vertical && { top: `${(item.offset + shift) * 100}%` }) } : {};
  return (
    <button type="button" className={cn(bar, 'border-border bg-accent text-left font-medium', onMove && 'cursor-grab touch-none')} style={{ ...style, ...moved }} title={item.title} aria-label={`${item.title}, ${toClock(item.start)}${onMove ? '. Arrow keys move it' : ''}`} {...nudged}>
      <span className="line-clamp-2 leading-tight break-words">{item.title}</span>
    </button>
  );
}

/** Only the agents' items have a state. */
const Bar = (props) => (props.item.state ? <AiBar {...props} /> : <OwnBar {...props} />);

const stateTints = { failed: 'text-danger', waiting: 'text-warning' };

/** What the agents did before the day began: a queue's result opens Needs Me, anything else its task. Folded on a narrow screen. */
function Overnight({ items, time }) {
  const [open, setOpen] = useState(false);
  const list = useId();
  if (!items.length) return null;
  return (
    <section className="grid gap-1.5">
      <h2 className="text-xs font-semibold text-muted-foreground">
        <span className="hidden @min-[640px]/board:inline">Overnight</span>
        <button type="button" className="flex min-h-9 items-center gap-1.5 @min-[640px]/board:hidden" aria-expanded={open} aria-controls={list} onClick={() => setOpen(!open)}>
          Overnight
          <Badge variant="secondary" className="px-1.5 py-0 tabular-nums">{items.length}</Badge>
          <ChevronDown aria-hidden="true" className={cn('size-3.5 transition-transform motion-reduce:transition-none', !open && '-rotate-90')} />
        </button>
      </h2>
      <ul id={list} className={cn('flex-wrap gap-1.5 @min-[640px]/board:flex', open ? 'flex' : 'hidden')}>
        {items.map((item) => {
          const Icon = item.result && item.state === 'ran' ? MoonStar : stateLooks[item.state][1];
          const words = `${stateWords[item.state]}${item.state === 'scheduled' ? ` ${time(item.start)}` : ''}`;
          return (
            <li key={item.key} className="min-w-0">
              <Link href={item.result ? '/attention' : `/tasks/${item.task_id}`} className="flex max-w-72 items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-hover" title={`${item.title}. ${words}`} aria-label={`${item.title}, ${words}`}>
                <Icon className={cn('size-3.5 shrink-0', stateTints[item.state] || 'text-muted-foreground')} aria-hidden="true" />
                <span className="truncate">{item.title}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Today by the clock (the list's other view): your time, what the agents did and are doing (one track when wide, side by side when narrow), and who is due to hear from you, with what is
 * queued for tonight beside it. `board` is `GET /day-timeline`; `events` and `plan` are what the list already read.
 */
export default function DayBoard({ board, events = [], plan = null, workStart, workEnd }) {
  const router = useRouter();
  const clock = useClock();
  // Read again each minute while the page is looked at, so running bars and the now line move.
  useEffect(() => {
    if (!board.now) return undefined;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') router.refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [board.now, router]);
  const now = board.now ? Number(board.now.slice(11, 13)) * 60 + Number(board.now.slice(14, 16)) : null;
  const own = ownItems(board.day, events, plan?.blocks);
  const ai = aiItems(board.day, board.ai, board.now);
  const axis = axisOf(own, ai, { workStart, workEnd, now });
  const { earlier, later } = cutAt(ai, axis.from);
  const length = axis.to - axis.from;
  const mine = placed(own, axis);
  const theirs = placed(later, axis);
  const all = placed([...own, ...later], axis);
  const hours = Array.from({ length: length / 60 + 1 }, (_, index) => axis.from + index * 60);
  const time = (minutes) => clock(toClock(minutes % 1440));
  const movable = plan && !['locked', 'drafting'].includes(plan.status);
  // Today opens an hour before now, or at the start of a block of yours already under way, so its title shows; another day at its start. Only on arriving at a day, so the minute's reread leaves it where it is.
  const scroller = useRef(null);
  const under = mine.filter((item) => item.start <= now && item.end > now).map((item) => item.start);
  const lead = now === null ? 0 : Math.max(0, (Math.min(now - 60, ...under) - axis.from) / length);
  useEffect(() => {
    const track = scroller.current?.querySelector('[data-track]');
    if (track) scroller.current.scrollLeft = lead * track.clientWidth;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.day]);
  async function move(block, start) {
    const end = start + (Date.parse(`${block.end_local}:00Z`) - Date.parse(`${block.start_local}:00Z`)) / 60_000;
    const at = (minutes) => `${board.day}T${toClock(minutes)}`;
    const blocks = plan.blocks.map((item) => ({ id: item.id, task_id: item.task_id, reason: item.reason, pinned: Boolean(item.pinned), start_local: item.id === block.id ? at(start) : item.start_local, end_local: item.id === block.id ? at(end) : item.end_local }));
    try {
      await apiFetch(`/plans/${plan.id}`, { method: 'PATCH', body: { blocks } });
      router.refresh();
    } catch (error) {
      toast.error('Could not move that', { description: error.message });
    }
  }
  const lanes = [['You', mine], ['AI', theirs]];
  const marker = now !== null && now >= axis.from && now <= axis.to ? ((now - axis.from) / length) * 100 : null;
  const others = board.others.length ? (
    <ul className="flex flex-wrap gap-1.5">
      {board.others.map((item) => (
        <li key={item.task_id}>
          <Link href={`/tasks/${item.task_id}`} className="flex max-w-72 items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-hover">
            <Hourglass className={cn('size-3.5 shrink-0', item.late ? 'text-danger' : 'text-muted-foreground')} aria-label={item.late ? 'Follow-up late' : 'Follow up'} />
            <span className="truncate">{item.who ? `${item.who}: ${item.title}` : item.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  ) : <span className="text-xs text-muted-foreground">Nothing due.</span>;
  return (
    <div className="grid gap-4" data-testid="day-board">
      <Overnight items={overnightList(board.results, earlier)} time={time} />
      {/* Wide: time runs across, yours and the agents' on one track, and scrolls when the day is longer than the page. */}
      <div className="hidden overflow-x-auto @min-[640px]/board:block" ref={scroller}>
        <div className="grid w-max min-w-full" style={{ gridTemplateColumns: `minmax(${(length / 60) * hourAcross}rem, 1fr)` }}>
          <div className="relative h-5 text-xs text-muted-foreground" aria-hidden="true" data-track>
            {hours.slice(0, -1).map((hour) => <span key={hour} className="absolute whitespace-nowrap" style={{ left: `${((hour - axis.from) / length) * 100}%` }}>{time(hour)}</span>)}
          </div>
          <div className="border-y border-divider py-2">
            <div className="relative" style={{ height: `${Math.max(1, ...all.map((item) => item.lanes)) * row}rem` }}>
              {marker === null ? null : <span className="absolute -inset-y-2 w-px bg-primary" style={{ left: `${marker}%` }} aria-hidden="true" />}
              {all.map((item) => <Bar key={item.key} item={item} style={across(item)} time={time} length={length} onMove={movable ? move : null} />)}
            </div>
          </div>
        </div>
      </div>
      {/* Narrow: time runs down, you beside the agents. */}
      <div className="grid grid-cols-[3.25rem_minmax(0,1fr)_minmax(0,1fr)] gap-x-2 @min-[640px]/board:hidden">
        <span />
        {lanes.map(([label]) => <h2 key={label} className="pb-1 text-xs font-semibold text-muted-foreground">{label}</h2>)}
        <div className="relative text-xs text-muted-foreground" aria-hidden="true">
          {hours.slice(0, -1).map((hour) => <span key={hour} className="absolute whitespace-nowrap" style={{ top: `${((hour - axis.from) / length) * 100}%` }}>{time(hour)}</span>)}
        </div>
        {lanes.map(([label, items]) => (
          <div key={label} className="relative border-l border-divider" style={{ height: `${(length / 60) * 3.5}rem` }}>
            {marker === null ? null : <span className="absolute inset-x-0 h-px bg-primary" style={{ top: `${marker}%` }} aria-hidden="true" />}
            {items.map((item) => <Bar key={item.key} item={item} style={down(item)} time={time} length={length} vertical onMove={movable ? move : null} />)}
          </div>
        ))}
      </div>
      <section className="grid gap-1.5"><h2 className="text-xs font-semibold text-muted-foreground">Others</h2>{others}</section>
      {board.tonight.length ? (
        <section className="grid gap-1.5 border-t border-divider pt-4">
          <h2 className="text-xs font-semibold text-muted-foreground">Tonight</h2>
          {board.tonight.map((run) => (
            <Link key={run.id} href={`/tasks/${run.task_id}`} className="flex min-w-0 items-center gap-1.5 rounded-md border border-border px-2 py-1.5 text-xs hover:bg-hover">
              <MoonStar className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{run.title}</span>
            </Link>
          ))}
        </section>
      ) : null}
    </div>
  );
}
