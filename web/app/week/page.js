import { Suspense } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { dayLabel } from '../../lib/plan.js';
import { addDays, mondayOf } from '../../lib/schedule.js';
import CopyButton from '../../components/CopyButton.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import StartOfWeek from '../../components/StartOfWeek.js';
import StartOfWeekRetainers from '../../components/StartOfWeekRetainers.js';
import WeekReview from '../../components/WeekReview.js';
import { Button } from '../../components/ui/button.js';

export const metadata = { title: 'Week' };

const descriptions = {
  past: 'A week that is over: what was finished, and what was planned or due in it and is still open.',
  current: 'This week: look ahead at what it holds, see how it is going, settle what needs a decision, then plan the rest.',
  future: 'Look at the week before you plan it: what it holds, what is behind, and what needs a decision. Then open the planner with the week settled.'
};

/**
 * Week (SDC-281), the Start of Week kickoff and the Weekly Review in one page, by where the week is. A week to come is the kickoff alone;
 * the current week is the kickoff with a "So far" step; a week that is over is the review alone. `?week=` is any day of the week.
 */
export default async function WeekPage({ searchParams }) {
  const params = await searchParams;
  const now = today();
  // With no week asked for, the API says which is the one to look at now (a weekend opens the coming week).
  const asked = /^\d{4}-\d{2}-\d{2}$/.test(params.week || '') && addDays(params.week, 0) === params.week ? mondayOf(params.week) : undefined;
  const [kickoff, links] = await Promise.all([asked && asked < mondayOf(now) ? { data: null } : getApiData(`/workflows/start-of-week${query({ week: asked })}`), getLinks()]);
  if (kickoff.error) return <Notice>{kickoff.error}</Notice>;
  const start = asked ?? kickoff.data.week.start;
  const end = addDays(start, 6);
  const mode = end < now ? 'past' : start > now ? 'future' : 'current';
  const review = mode === 'future' ? { data: null } : await getApiData(`/review${query({ week: start, today: now })}`);
  if (review.error) return <Notice>{review.error}</Notice>;
  const here = (day) => `/week?week=${day}`;
  // Biz is read for the retainers (two reads a client), so the page draws first and they fill in when they arrive.
  const retainers = mode === 'past' ? null : getApiData('/retainers');
  return (
    <>
      <PageHeading title="Week" detail={`${dayLabel(start)} to ${dayLabel(end)}`} description={descriptions[mode]}>
        <Button asChild variant="outline" size="icon" aria-label="Previous week"><Link href={here(addDays(start, -7))}><ChevronLeft aria-hidden="true" /></Link></Button>
        {mode === 'current' ? null : <Button asChild variant="outline" size="sm"><Link href="/week">This Week</Link></Button>}
        <Button asChild variant="outline" size="icon" aria-label="Next week"><Link href={here(addDays(start, 7))}><ChevronRight aria-hidden="true" /></Link></Button>
        <CopyButton text={mode === 'past' ? review.data.markdown : kickoff.data.markdown} label="Copy as markdown" />
      </PageHeading>
      {mode === 'past' ? <WeekReview review={review.data} links={links} mode="past" /> : (
        <StartOfWeek kickoff={kickoff.data} links={links}
          review={mode === 'current' ? <WeekReview review={review.data} links={links} mode="current" /> : null}
          retainers={<Suspense fallback={<p className="text-sm text-muted-foreground">Reading Biz…</p>}><StartOfWeekRetainers retainers={retainers} /></Suspense>} />
      )}
    </>
  );
}
