import { Suspense } from 'react';
import Link from 'next/link';
import { ColorDot } from '@seferdesign/ui';
import { clientColor, halfHourText, plural } from '../lib/format.js';
import { PaceBadge } from './ClientRetainer.js';

/** A ring that fills as much as `percent` (up to a full turn), with `children` inside it. Red when `over`, amber when `ahead`, else the accent. */
function Ring({ percent, tone, label, children }) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const shown = Math.min(Math.max(percent, 0), 100);
  return (
    <div className="relative size-24 shrink-0" role="img" aria-label={label}>
      <svg viewBox="0 0 80 80" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="40" cy="40" r={radius} fill="none" strokeWidth="6" className="stroke-muted" />
        <circle cx="40" cy="40" r={radius} fill="none" strokeWidth="6" strokeLinecap="round" className={tone} strokeDasharray={circumference} strokeDashoffset={circumference * (1 - shown / 100)} />
      </svg>
      <div className="absolute inset-0 grid place-content-center text-center leading-tight">{children}</div>
    </div>
  );
}

/** The ring and the pace once Biz has been read (streamed in, so the cards do not wait on it); the open count alone when there is no retainer. */
async function RetainerRing({ retainers, client }) {
  const { data } = await retainers;
  const item = client.retainer_hours ? (data?.items || []).find((entry) => entry.client === client.slug) : null;
  if (!item?.available) {
    return <Ring percent={0} tone="stroke-primary" label={`${client.open_count} open`}><span className="text-xl font-semibold tabular-nums">{client.open_count}</span><span className="text-[11px] text-muted-foreground">open</span></Ring>;
  }
  const tone = item.over ? 'stroke-danger' : item.pace === 'ahead' ? 'stroke-warning' : 'stroke-primary';
  return (
    <div className="flex items-center gap-4">
      <Ring percent={item.percent} tone={tone} label={`${item.percent}% of the retainer used`}>
        <span className="text-sm font-semibold tabular-nums">{halfHourText(item.used_minutes)}</span>
        <span className="text-[11px] text-muted-foreground">of {halfHourText(item.retainer_minutes)}</span>
      </Ring>
      <PaceBadge item={item} />
    </div>
  );
}

/** A client as a card: its retainer as a ring (or the open count when it has none), its name and pace, and how much is in it. */
export default function ClientCard({ client, retainers }) {
  return (
    <Link href={`/clients/${client.slug}`} className="group grid gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring">
      <Suspense fallback={<div className="size-24 rounded-full border-[6px] border-muted" aria-hidden="true" />}>
        <RetainerRing retainers={retainers} client={client} />
      </Suspense>
      <div className="grid gap-1">
        <span className="flex items-center gap-2 text-[1.0625rem] font-semibold leading-snug">
          <ColorDot color={clientColor(client)} className="size-2" />{client.name}
          {client.status !== 'active' ? <span className="text-sm font-normal capitalize text-muted-foreground"> · {client.status}</span> : null}
        </span>
        <span className="text-sm text-muted-foreground">{plural(Number(client.project_count), 'project')} · {client.open_count} open{client.active_count ? ` · ${client.active_count} in progress` : ''}</span>
      </div>
    </Link>
  );
}
