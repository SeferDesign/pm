import { Gauge } from 'lucide-react';
import { getApiData } from '../lib/api.js';
import { durationText, formatDate } from '../lib/format.js';
import { Badge } from '@seferdesign/ui';
import { periodNames } from '../lib/retainer.js';
import RetainerBar, { paceBadges } from './RetainerBar.js';

/**
 * How a client's retainer stands this period: the time logged for it in Biz and not yet on an invoice, against the hours it pays for, and
 * whether that is ahead of, on or behind how far through the period it is. Nothing when the client has no retainer.
 */
export default async function RetainerPanel({ client }) {
  if (!client.retainer_hours) return null;
  const { data, error } = await getApiData(`/clients/${encodeURIComponent(client.slug)}/retainer`);
  const period = periodNames[client.retainer_period] || 'month';
  const heading = (
    <h2 className="flex items-center gap-2 text-lg font-semibold"><Gauge className="size-4 text-muted-foreground" aria-hidden="true" />Retainer</h2>
  );
  if (error || !data?.available) {
    return (
      <section className="grid gap-2">
        {heading}
        <p className="text-sm text-muted-foreground">{client.retainer_hours}h a {period}. {error || data?.reason}.</p>
      </section>
    );
  }
  const [variant, label] = paceBadges[data.pace] || paceBadges.on_track;
  return (
    <section className="grid gap-3" data-testid="retainer">
      {heading}
      <div className="grid gap-2 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-2xl font-semibold tabular-nums">{durationText(data.used_minutes)}</span>
          <span className="text-sm text-muted-foreground">of {durationText(data.retainer_minutes)} this {period} ({data.percent}%)</span>
          <Badge variant={data.over ? 'danger' : variant} className="ml-auto">{data.over ? 'Over the retainer' : label}</Badge>
        </div>
        <RetainerBar data={data} period={period} />
        <p className="text-sm text-muted-foreground">
          {data.elapsed_percent}% of the {period} is gone ({formatDate(data.period_start)} to {formatDate(data.period_end)}), so about {durationText(data.expected_minutes)} is where it should be.
          At this pace the {period} ends at {durationText(data.projected_minutes)}.
          {' '}Time logged in Biz and not yet on an invoice{data.billable_minutes !== data.used_minutes ? `, ${durationText(data.billable_minutes)} of it billable` : ''}.
        </p>
      </div>
    </section>
  );
}
