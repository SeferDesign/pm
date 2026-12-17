import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { clientColor, durationText, formatDate } from '../lib/format.js';
import { periodNames, retainerOutlook } from '../lib/retainer.js';
import { Badge } from './ui/badge.js';
import RetainerBar, { paceBadges } from './RetainerBar.js';

const warnings = { overrun: 'Heading for an overrun', under: 'Using less than it pays for' };

/** One client's retainer in the overview: hours used, its pace and where the period ends at that pace. */
function RetainerCard({ item }) {
  const period = periodNames[item.period] || 'month';
  const [variant, label] = paceBadges[item.pace] || paceBadges.on_track;
  return (
    <li className="grid gap-2 rounded-lg border border-border bg-card p-4" data-testid="retainer-card" data-pace={item.available ? item.pace : 'unread'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href={`/clients/${item.client}`} className="inline-flex items-center gap-2 font-medium hover:underline">
          <span className="client-dot" style={{ backgroundColor: clientColor({ slug: item.client, color: item.client_color }) }} />{item.client_name}
        </Link>
        <span className="text-sm text-muted-foreground">{item.hours}h a {period}</span>
        {item.available ? (
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            {item.warning ? <Badge variant={item.warning === 'overrun' ? 'danger' : 'warning'}><TriangleAlert aria-hidden="true" />{warnings[item.warning]}</Badge> : null}
            <Badge variant={item.over ? 'danger' : variant}>{item.over ? 'Over the retainer' : label}</Badge>
          </span>
        ) : null}
      </div>
      {item.available ? (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-xl font-semibold tabular-nums">{durationText(item.used_minutes)}</span>
            <span className="text-sm text-muted-foreground">of {durationText(item.retainer_minutes)} this {period} ({item.percent}%)</span>
          </div>
          <RetainerBar data={item} period={period} />
          <p className="text-sm text-muted-foreground">
            {retainerOutlook(item)} by {formatDate(item.period_end)}; about {durationText(item.expected_minutes)} is where it should be, with {item.elapsed_percent}% of the {period} gone.
          </p>
        </>
      ) : <p className="text-sm text-muted-foreground">{item.reason}.</p>}
    </li>
  );
}

/** Every client's retainer, the ones behind pace first (the API's order). */
export default function RetainerOverview({ items }) {
  return <ul className="grid gap-3 lg:grid-cols-2">{items.map((item) => <RetainerCard key={item.client} item={item} />)}</ul>;
}
