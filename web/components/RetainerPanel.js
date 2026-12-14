import { Gauge } from 'lucide-react';
import { getApiData } from '../lib/api.js';
import { durationText, formatDate } from '../lib/format.js';
import { Badge } from './ui/badge.js';

const paceBadges = { ahead: ['warning', 'Ahead of pace'], on_track: ['success', 'On track'], behind: ['info', 'Behind pace'] };
const periodNames = { weekly: 'week', monthly: 'month', quarterly: 'quarter' };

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
  const used = Math.min(data.percent, 100);
  const elapsed = Math.min(Math.max(data.elapsed_percent, 0), 100);
  return (
    <section className="grid gap-3" data-testid="retainer">
      {heading}
      <div className="grid gap-2 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-2xl font-semibold tabular-nums">{durationText(data.used_minutes)}</span>
          <span className="text-sm text-muted-foreground">of {durationText(data.retainer_minutes)} this {period} ({data.percent}%)</span>
          <Badge variant={data.over ? 'danger' : variant} className="ml-auto">{data.over ? 'Over the retainer' : label}</Badge>
        </div>
        {/* The bar is the share used; the "Pace" line is how far through the period it is, so the bar should reach it. */}
        <div className="relative pt-5" role="img" aria-label={`${data.percent}% of the retainer used, ${data.elapsed_percent}% of the ${period} gone`}>
          <div className="h-5 overflow-hidden rounded-full bg-muted">
            <div className={`h-full ${data.over ? 'bg-danger' : 'bg-primary'}`} style={{ width: `${used}%` }} />
          </div>
          <div className="absolute inset-y-0 w-0" style={{ left: `${elapsed}%` }} data-testid="retainer-pace">
            <span className={`absolute top-0 whitespace-nowrap text-xs font-medium leading-none text-foreground ${elapsed < 8 ? 'left-0' : elapsed > 92 ? 'right-0' : '-translate-x-1/2'}`}>Pace</span>
            <div className="absolute bottom-[-4px] top-[14px] w-0.5 -translate-x-1/2 rounded bg-foreground ring-2 ring-card" />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {data.elapsed_percent}% of the {period} is gone ({formatDate(data.period_start)} to {formatDate(data.period_end)}), so about {durationText(data.expected_minutes)} is where it should be.
          At this pace the {period} ends at {durationText(data.projected_minutes)}.
          {' '}Time logged in Biz and not yet on an invoice{data.billable_minutes !== data.used_minutes ? `, ${durationText(data.billable_minutes)} of it billable` : ''}.
        </p>
      </div>
    </section>
  );
}
