import { durationText, plural } from './format.js';

export const periodNames = { weekly: 'week', monthly: 'month', quarterly: 'quarter' };

/** Where the period ends at the pace so far: "Heading for 30h, 10h over", or "Heading for 8h of 20h". */
export function retainerOutlook(item) {
  const over = item.projected_minutes - item.retainer_minutes;
  return over > 0 ? `Heading for ${durationText(item.projected_minutes)}, ${durationText(over)} over` : `Heading for ${durationText(item.projected_minutes)} of ${durationText(item.retainer_minutes)}`;
}

/** The line over the overview: how many clients are behind pace, how many are heading for an overrun, how many could not be read. */
export function retainerSummary(items) {
  const behind = items.filter((item) => item.available && item.pace === 'behind' && !item.over).length;
  const overrun = items.filter((item) => item.warning === 'overrun').length;
  const unread = items.filter((item) => !item.available).length;
  const parts = [
    behind && `${behind} behind pace`,
    overrun && `${overrun} heading for an overrun`,
    unread && `${unread} Biz could not read`
  ].filter(Boolean);
  return parts.length ? `${plural(items.length, 'retainer')}: ${parts.join(', ')}.` : `${plural(items.length, 'retainer')}, all on track.`;
}
