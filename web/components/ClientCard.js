import { Suspense } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { ColorDot } from '@seferdesign/ui';
import { clientColor, halfHourText } from '../lib/format.js';
import { PaceBadge } from './ClientRetainer.js';

/** The retainer's time and pace once Biz has been read (streamed in, so the list does not wait on it); nothing without a figure. */
async function Retainer({ retainers, client }) {
  const { data } = await retainers;
  const item = (data?.items || []).find((entry) => entry.client === client.slug);
  if (!item?.available) return null;
  return (
    <span className="flex items-center gap-2">
      <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{halfHourText(item.used_minutes)} of {halfHourText(item.retainer_minutes)}</span>
      <PaceBadge item={item} />
    </span>
  );
}

/** A client as a row of the list: its name in its color, and its retainer when there is a figure. */
export default function ClientCard({ client, retainers }) {
  return (
    <li>
      <Link href={`/clients/${client.slug}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50">
        <ColorDot color={clientColor(client)} className="size-2" />
        <span className="text-sm font-medium">{client.name}</span>
        {client.status !== 'active' ? <span className="text-sm capitalize text-muted-foreground">{client.status}</span> : null}
        <span className="ml-auto flex items-center gap-3">
          {client.retainer_hours ? <Suspense><Retainer retainers={retainers} client={client} /></Suspense> : null}
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </span>
      </Link>
    </li>
  );
}
