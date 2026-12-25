import Link from 'next/link';
import { Flag } from 'lucide-react';
import { formatDate, sourceLabels } from '../lib/format.js';
import { hasTimeline, monthTicks, progressText, projectLine, targetSourceText, targetSummary, timelineSpan } from '../lib/timeline.js';

const ROW = 16;

/** Where a label sits so it does not run off the line: centred on its mark, or pulled in near an end. */
function labelStyle(mark, top) {
  if (mark.position < 12) return { left: `${mark.position}%`, top, transform: 'translateX(-4px)' };
  if (mark.position > 88) return { right: `${100 - mark.position}%`, top, transform: 'translateX(4px)', textAlign: 'right' };
  return { left: `${mark.position}%`, top, transform: 'translateX(-50%)' };
}

function Line({ project, span, today, ticks }) {
  const line = projectLine(project, span, today);
  const top = 14 + 2;
  const labels = line.marks.map((mark) => `${mark.name}, ${formatDate(mark.day)}`).join('; ');
  return (
    <div className="grid gap-1">
    <div className="relative h-8 sm:h-[var(--timeline-height)]" style={{ '--timeline-height': `${14 + 18 + line.rows * ROW}px` }} role="group" aria-label={`Timeline: ${labels || 'no dates'}. Today is ${formatDate(today)}.`}>
      {ticks.map((tick) => <span key={tick.day} aria-hidden="true" className="absolute bottom-0 top-3 w-px bg-border/60" style={{ left: `${tick.position}%` }} />)}
      {/* The stretch from where the project starts to its target; the part already behind us is darker. */}
      <span aria-hidden="true" className="absolute h-0.5 rounded bg-border" style={{ left: `${line.from}%`, width: `${Math.max(line.to - line.from, 0.5)}%`, top: top + 8 }} />
      <span aria-hidden="true" className="absolute h-0.5 rounded bg-primary/70" style={{ left: `${line.from}%`, width: `${((line.to - line.from) * line.passed) / 100}%`, top: top + 8 }} />
      <span aria-hidden="true" className="absolute top-0 bottom-0 w-px bg-primary" style={{ left: `${line.now}%` }} />
      <span aria-hidden="true" className="absolute top-0 -translate-x-1/2 rounded-sm bg-background px-1 text-[10px] font-medium leading-none text-primary" style={{ left: `${line.now}%` }}>Today</span>
      {line.marks.map((mark) => (
        <div key={`${mark.kind}-${mark.day}-${mark.name}`} data-mark={mark.kind} data-day={mark.day}>
          <span className="absolute -translate-x-1/2" style={{ left: `${mark.position}%`, top: top + 1 }} title={`${mark.name}: ${formatDate(mark.day)}`}>
            {mark.kind === 'target'
              ? <Flag className="size-4 fill-primary text-primary" aria-hidden="true" />
              : <span className="block size-3 rotate-45 rounded-[2px] border-2 border-foreground bg-background" />}
          </span>
          <span className="absolute hidden max-w-[40%] truncate whitespace-nowrap text-xs text-muted-foreground sm:block" style={labelStyle(mark, top + 22 + mark.row * ROW)}>
            <span className={mark.kind === 'target' ? 'font-medium text-foreground' : undefined}>{mark.name}</span>, {formatDate(mark.day).replace(/, \d{4}$/, '')}
          </span>
        </div>
      ))}
    </div>
    {/* A narrow screen has no room to label the marks on the line, so they are listed under it. */}
    <ul className="grid gap-0.5 text-xs text-muted-foreground sm:hidden" aria-hidden="true">
      {line.marks.map((mark) => (
        <li key={`${mark.kind}-${mark.day}-${mark.name}`} className="flex items-center gap-1.5">
          {mark.kind === 'target' ? <Flag className="size-3 fill-primary text-primary" /> : <span className="ml-0.5 mr-0.5 block size-2 rotate-45 border border-foreground" />}
          <span className={mark.kind === 'target' ? 'font-medium text-foreground' : undefined}>{mark.name}</span>, {formatDate(mark.day)}
        </li>
      ))}
    </ul>
    </div>
  );
}

/**
 * Projects on one shared timeline: a line from where each started to its target, its milestones marked on it (pm's own, and the ones GitHub
 * and Linear report), and today. A project with no target date or milestones is left off. With `showNames` each line says whose it is, as on a
 * client's page; alone, it is the project's own (its page).
 */
export default function ProjectTimeline({ projects, today, showNames = false }) {
  const drawn = projects.filter(hasTimeline);
  if (!drawn.length) return null;
  const span = timelineSpan(drawn, today);
  const ticks = monthTicks(span);
  return (
    <div className="grid gap-3">
      <div className="relative h-4 text-xs text-muted-foreground" aria-hidden="true">
        {ticks.map((tick) => <span key={tick.day} className="absolute -translate-x-1/2" style={{ left: `${tick.position}%` }}>{tick.label}</span>)}
        {!ticks.length ? <><span className="absolute left-0">{formatDate(span.start)}</span><span className="absolute right-0">{formatDate(span.end)}</span></> : null}
      </div>
      <ul className="grid gap-4">
        {drawn.map((project) => (
          <li key={project.id} className="grid gap-1">
            {showNames ? (
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <Link href={`/projects/${project.id}`} className="font-medium hover:underline">{project.name}</Link>
                <span className="text-xs text-muted-foreground">
                  {[targetSummary(project, today), targetSourceText(project, sourceLabels), progressText(project.progress)].filter(Boolean).join(', ')}
                </span>
              </div>
            ) : null}
            <Line project={project} span={span} today={today} ticks={ticks} />
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground" aria-hidden="true">
        <Flag className="mr-1 inline size-3 fill-primary text-primary" />target date <span className="ml-3 mr-1 inline-block size-2 rotate-45 border border-foreground align-baseline" />milestone <span className="ml-3 text-primary">|</span> today
      </p>
    </div>
  );
}
