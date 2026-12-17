import { Suspense } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getApiData, getLinks, query } from '../../../lib/api.js';
import { dayLabel } from '../../../lib/plan.js';
import { addDays } from '../../../lib/schedule.js';
import CopyButton from '../../../components/CopyButton.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import StartOfWeek from '../../../components/StartOfWeek.js';
import StartOfWeekRetainers from '../../../components/StartOfWeekRetainers.js';
import { Button } from '../../../components/ui/button.js';

export const metadata = { title: 'Start of Week' };

export default async function StartOfWeekPage({ searchParams }) {
  const params = await searchParams;
  const week = /^\d{4}-\d{2}-\d{2}$/.test(params.week || '') ? params.week : undefined;
  // Biz is read for the retainers (two reads a client), so the page draws first and they fill in when they arrive.
  const retainers = getApiData('/retainers');
  const [{ data, error }, links] = await Promise.all([getApiData(`/workflows/start-of-week${query({ week })}`), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  const here = (day) => `/workflows/start-of-week?week=${day}`;
  return (
    <>
      <PageHeading title="Start of Week" detail={`${dayLabel(data.week.start)} to ${dayLabel(data.week.end)}`}
        description="Look at the week before you plan it: what it holds, what is behind, and what needs a decision. Then open the planner with the week settled.">
        <Button asChild variant="outline" size="icon" aria-label="Previous week"><Link href={here(addDays(data.week.start, -7))}><ChevronLeft aria-hidden="true" /></Link></Button>
        <Button asChild variant="outline" size="icon" aria-label="Next week"><Link href={here(addDays(data.week.start, 7))}><ChevronRight aria-hidden="true" /></Link></Button>
        <CopyButton text={data.markdown} label="Copy as markdown" />
      </PageHeading>
      <StartOfWeek kickoff={data} links={links}
        retainers={<Suspense fallback={<p className="text-sm text-muted-foreground">Reading Biz…</p>}><StartOfWeekRetainers retainers={retainers} /></Suspense>} />
    </>
  );
}
