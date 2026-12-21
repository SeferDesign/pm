import { durationText } from '../lib/format.js';
import { periodNames } from '../lib/retainer.js';
import { Badge } from '@seferdesign/ui';
import RetainerBar, { paceBadges } from './RetainerBar.js';

/** The pace as a badge: over the retainer, or ahead of, on or behind pace. */
export function PaceBadge({ item }) {
  const [variant, label] = paceBadges[item.pace] || paceBadges.on_track;
  return <Badge variant={item.over ? 'danger' : variant}>{item.over ? 'Over the retainer' : label}</Badge>;
}

/**
 * A client's retainer in the Clients list: the time used so far out of the total, a bar with the pace line across it, and a badge for
 * behind, on or ahead of pace. The pace's detail (where the period ends, the dates) is on the client's own page. Nothing when the client has
 * no retainer; a short line when Biz could not be read.
 */
export function RetainerCell({ item }) {
  if (!item) return <span className="text-muted-foreground" aria-label="No retainer">–</span>;
  const period = periodNames[item.period] || 'month';
  if (!item.available) return <span className="text-sm text-muted-foreground" title={item.reason}>{item.hours}h a {period}, not read</span>;
  return (
    <div className="grid min-w-44 gap-0.5" data-testid="client-retainer" data-pace={item.over ? 'over' : item.pace}>
      <div className="flex items-center justify-between gap-2">
        <span className="whitespace-nowrap text-sm tabular-nums"><span className="font-medium">{durationText(item.used_minutes)}</span> <span className="text-muted-foreground">of {durationText(item.retainer_minutes)}</span></span>
        <PaceBadge item={item} />
      </div>
      <RetainerBar data={item} period={period} compact />
    </div>
  );
}

/** The cell for one client once the retainers have been read (streamed in, so the list does not wait on Biz). */
export default async function ClientRetainer({ retainers, slug }) {
  const { data } = await retainers;
  return <RetainerCell item={(data?.items || []).find((item) => item.client === slug)} />;
}
