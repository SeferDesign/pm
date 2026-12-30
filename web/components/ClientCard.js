import { Suspense } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { ColorDot } from '@seferdesign/ui';
import { clientColor, dayWord, halfHourText } from '../lib/format.js';
import ClientRow from './ClientRow.js';
import LateChip from './LateChip.js';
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

/** A client as a row of the list: its name in its color, what is late, how much is open and its retainer when there is a figure. */
export default function ClientCard({ client, retainers }) {
  return (
    <ClientRow client={client}>
      <ColorDot color={clientColor(client)} className="size-2" />
      {/* Its ::after covers the row, so the whole row opens the client; the open count sits above it. */}
      <Link href={`/clients/${client.slug}`} data-list-open className="text-sm font-medium after:absolute after:inset-0">{client.name}</Link>
      {client.abbreviation ? <span className="text-xs text-muted-foreground">{client.abbreviation}</span> : null}
      {client.status !== 'active' ? <span className="text-sm capitalize text-muted-foreground">{client.status}</span> : null}
      {client.pause?.ends_on ? <span className="text-sm text-muted-foreground">Until {dayWord(client.pause.ends_on)}</span> : null}
      <span className="ml-auto flex items-center gap-3">
        <LateChip day={client.earliest_day} />
        {client.open_count ? <Link href={`/tasks?client=${client.slug}`} className="relative z-10 text-sm text-muted-foreground tabular-nums hover:text-foreground hover:underline">{client.open_count} open</Link> : null}
        {client.retainer_hours ? <Suspense><Retainer retainers={retainers} client={client} /></Suspense> : null}
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </span>
    </ClientRow>
  );
}
