import Link from 'next/link';
import { Bell, ChevronRight } from 'lucide-react';
import { getApiData } from '../lib/api.js';
import { buttonVariants } from '@seferdesign/ui';

/**
 * On Today: how many things need the person now (agents, pull requests, reviews, overdue tasks), with a button to Needs Me. Nothing when
 * there are none. It asks for the same count as the sidebar (`readShellData`), so the two share one answer.
 */
export default async function NeedsYouStrip({ today }) {
  const { data } = await getApiData(`/attention?today=${today}&summary=true`);
  const count = Number(data?.count) || 0;
  if (!count) return null;
  return (
    <div className="flex items-center gap-3 rounded-lg bg-danger-soft py-1.5 pl-4 pr-2" role="status">
      <Bell className="size-4 shrink-0 text-danger" aria-hidden="true" />
      <p className="text-sm font-semibold">{count} {count === 1 ? 'thing needs' : 'things need'} you.</p>
      <Link href="/attention" className={`${buttonVariants({ variant: 'outline', size: 'sm' })} ml-auto bg-card! text-foreground!`}>Decide <ChevronRight aria-hidden="true" /></Link>
    </div>
  );
}
