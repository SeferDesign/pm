// The layout of a project's timeline (SDC-231): where a start, a target, milestones and today fall on a line, as percentages of its width.
// Days are "YYYY-MM-DD" text, so there is no time zone to get wrong once "today" is known. Not a risk judgement: just dates.
import { dayWord, plural } from './format.js';

const DAY = 86_400_000;
const at = (day) => Date.parse(`${day}T12:00:00Z`);
const between = (from, to) => Math.round((at(to) - at(from)) / DAY);

/** The days a project puts on a timeline: when it started, its milestones and its target. */
export function projectDays(project) {
  return [project.start_date, ...(project.milestones || []).map((mark) => mark.date), project.target_date].filter(Boolean);
}

/** Whether a project has anything to draw: a target date or a milestone. */
export const hasTimeline = (project) => Boolean(project.target_date || project.milestones?.length);

/**
 * The span a set of projects share: from the earliest of their days (and today) to the latest, at least a week wide. Today is included, so a
 * project that is past its target still shows where it is now.
 */
export function timelineSpan(projects, today) {
  const days = [today, ...projects.filter(hasTimeline).flatMap(projectDays)].sort();
  const [first, last] = [days[0], days.at(-1)];
  const length = Math.max(between(first, last), 7);
  // A little room either side so the first and last marks are not on the edge.
  return { start: first, end: last, days: length, pad: Math.max(1, Math.round(length * 0.03)) };
}

/** Where a day falls in a span, 0 to 100 (not clamped: a day outside the span is outside the line). */
export function positionOf(day, span) {
  const total = span.days + span.pad * 2;
  return ((between(span.start, day) + span.pad) / total) * 100;
}

/** Month starts inside the span, for the scale above the line: [{ day, position, label }]. A short span has none and the scale says its two ends. */
export function monthTicks(span) {
  const ticks = [];
  const [year, month] = span.start.split('-').map(Number);
  for (let step = 1; step < 60; step += 1) {
    const total = year * 12 + (month - 1) + step;
    const day = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
    if (day > span.end) break;
    ticks.push({ day, position: positionOf(day, span), label: new Intl.DateTimeFormat('en-US', { month: 'short', ...(day.endsWith('-01-01') ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`)) });
  }
  // Only as many as read: more than about eight would crowd the scale.
  const keep = Math.ceil(ticks.length / 8);
  return ticks.filter((_, index) => index % keep === 0);
}

/**
 * What a project draws on a line: its marks (the target last), each with where it falls and which row its label sits on (labels that would
 * overlap are put on another row), and how much of the line to its target is behind us.
 */
export function projectLine(project, span, today) {
  const marks = [
    ...(project.milestones || []).map((mark) => ({ kind: 'milestone', name: mark.name, day: mark.date, source: mark.source, url: mark.url })),
    ...(project.target_date ? [{ kind: 'target', name: 'Target', day: project.target_date, source: project.target_date_source }] : [])
  ].sort((left, right) => left.day.localeCompare(right.day) || (left.kind === 'target' ? 1 : -1)).map((mark) => ({ ...mark, position: positionOf(mark.day, span) }));
  // Labels take up room: put each on the first row whose last label is far enough back, else the row where it is furthest from the last one.
  const gap = 16;
  const rows = [];
  for (const mark of marks) {
    let row = rows.findIndex((last) => mark.position - last >= gap);
    if (row === -1) row = rows.length < 3 ? rows.length : rows.indexOf(Math.min(...rows));
    rows[row] = mark.position;
    mark.row = row;
  }
  const start = project.start_date && project.start_date <= (project.target_date || today) ? project.start_date : marks[0]?.day || today;
  const end = project.target_date || marks.at(-1)?.day || today;
  return {
    marks,
    rows: Math.max(rows.length, 1),
    from: positionOf(start, span),
    to: positionOf(end, span),
    // Today, on the line, and how far from the start to the end it is (0 to 100 of the project's own stretch).
    now: positionOf(today, span),
    passed: today >= end ? 100 : today <= start ? 0 : Math.round((between(start, today) / Math.max(between(start, end), 1)) * 100)
  };
}

/** "Due Dec 20 (in 3 days)", "Due today", "Was due Dec 1 (16 days ago)", or null without a target. */
export function targetSummary(project, today) {
  if (!project.target_date) return null;
  const days = between(today, project.target_date);
  if (days === 0) return 'Due today';
  const when = dayWord(project.target_date, today);
  return days > 0 ? `Due ${when} (in ${plural(days, 'day')})` : `Was due ${when} (${plural(-days, 'day')} ago)`;
}

/** "7 of 12 done", or null when the project has no tasks at all. */
export function progressText(progress) {
  if (!progress?.total) return null;
  return `${progress.done} of ${progress.total} done`;
}

/** Where a project's target came from, in words, when it is not pm's own: "from Linear". */
export function targetSourceText(project, labels) {
  return project.target_date && project.target_date_source && project.target_date_source !== 'pm' ? `from ${labels[project.target_date_source] || project.target_date_source}` : null;
}
