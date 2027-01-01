// Today's timeline: where each thing sits on the clock. The Apple app's `DayBoard` lays it out the same way.
import { layoutLanes, minutesOfLocal } from './plan.js';

const day = 24 * 60;
/** The least a bar takes, so a two-minute run can still be read and clicked. */
const shortest = 30;

/** Minutes into `date` of a local time; a time on a later day is its midnight. */
const minutes = (text, date) => (text.slice(0, 10) > date ? day : text.slice(0, 10) < date ? 0 : minutesOfLocal(text));

/** What of your own time is on the day: busy events and the plan's blocks. */
export function ownItems(date, events = [], blocks = []) {
  return [
    ...events.filter((event) => !event.all_day && !event.ignored && event.days.includes(date))
      .map((event) => ({ key: `e${event.key}`, kind: 'event', title: event.title, start: minutes(event.start_local, date), end: minutes(event.end_local, date) })),
    ...blocks.filter((block) => block.start_local.slice(0, 10) === date)
      .map((block) => ({ key: `b${block.id}`, kind: 'block', block, title: block.title, start: minutes(block.start_local, date), end: minutes(block.end_local, date) }))
  ];
}

/** The agents' items with minutes: one still going ends now, one not started yet only marks its start. */
export const aiItems = (date, ai = [], now = null) => ai.map((item) => {
  const start = minutes(item.start, date);
  const end = item.end ? minutes(item.end, date) : item.state === 'running' && now ? minutes(now, date) : start;
  return { ...item, start, end };
});

/**
 * The hours shown: the working day, starting earlier only for your own time, and ending late enough for everything on it. What the agents
 * did before it is listed apart (`cutAt`), so the night takes no room.
 */
export function axisOf(own, ai = [], { workStart = '09:00', workEnd = '17:00', now = null } = {}) {
  const at = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
  const starts = [at(workStart), ...own.map((item) => item.start)];
  const ends = [at(workEnd), ...[...own, ...ai].map((item) => Math.max(item.end, item.start + shortest)), ...(now === null ? [] : [now + 30])];
  const from = Math.floor(Math.min(...starts) / 60) * 60;
  const to = Math.min(Math.ceil(Math.max(...ends) / 60) * 60, day);
  return { from: Math.min(from, to - 60), to };
}

/** The agents' items over by `from`, and the rest, one that began before it starting there. */
export function cutAt(ai, from) {
  const over = (item) => item.start < from && item.end <= from;
  return { earlier: ai.filter(over), later: ai.filter((item) => !over(item)).map((item) => ({ ...item, start: Math.max(item.start, from) })) };
}

/** What Overnight lists, a task once: the Tonight queue's results, then the latest of what else the agents did before the hours shown. */
export function overnightList(results, earlier) {
  const listed = new Map(results.map((run) => [run.task_id, { key: `r${run.id}`, task_id: run.task_id, title: run.title, state: run.status === 'failed' ? 'failed' : 'ran', result: true }]));
  const latest = new Map(earlier.map((item) => [item.task_id, item]));
  for (const [id, item] of latest) if (!listed.has(id)) listed.set(id, item);
  return [...listed.values()];
}

/** Each item with its place: `offset` and `size` as fractions of the axis, and which of `lanes` side by side it takes. */
export function placed(items, { from, to }) {
  const spans = items.map((item) => ({ top: item.start, bottom: Math.max(item.end, item.start + shortest) }));
  const lanes = layoutLanes(spans);
  const length = to - from;
  return items.map((item, index) => {
    const start = Math.max(spans[index].top, from);
    return { ...item, offset: (start - from) / length, size: (Math.min(spans[index].bottom, to) - start) / length, lane: lanes[index].lane, lanes: lanes[index].lanes };
  });
}

export const stateWords = { running: 'Running', waiting: 'Waiting on you', ran: 'Ran', failed: 'Failed', scheduled: 'Starts' };
