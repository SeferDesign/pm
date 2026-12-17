// Every client's retainer at once: the time logged in Biz this period against the hours it pays for (`retainer.js` does the arithmetic),
// the ones that need a look first, and the warning worth a notification (heading for an overrun, or for using far less than paid for).
import { readWithCredentials } from './accounts.js';
import { listBizOpenTime } from './biz.js';
import { defaultRetainerPeriod, periodOf, retainerPace } from './retainer.js';

// A warning waits until this much of the period is gone, so a first busy day (or a quiet one) is not a forecast.
const overrunFrom = 25;
const underFrom = 50;
// Heading for more than this share of the retainer is an overrun, for less than this share is under-use.
const overrunShare = 1.1;
const underShare = 0.8;

/**
 * What is worth warning about for a retainer that `retainerPace` described: `overrun` (over already, or ahead of pace and heading for more than
 * a tenth over the retainer once a quarter of the period is gone), `under` (behind pace and heading for more than a fifth short of the retainer
 * once half of it is gone) or null. A retainer on track is never warned about.
 */
export function retainerWarning(pace) {
  if (!pace || !pace.retainer_minutes) return null;
  if (pace.over || (pace.pace === 'ahead' && pace.elapsed_percent >= overrunFrom && pace.projected_minutes > pace.retainer_minutes * overrunShare)) return 'overrun';
  if (pace.pace === 'behind' && pace.elapsed_percent >= underFrom && pace.projected_minutes < pace.retainer_minutes * underShare) return 'under';
  return null;
}

/**
 * How one client's retainer stands: `{ client, hours, period, configured, available, reason?, ...pace }`. `available` is false, with a `reason`,
 * when Biz cannot say. `credentials` are the connected accounts (`loadCredentials`), `today` a day and `workdays` the weekdays that count.
 */
export async function readRetainer(client, { credentials, today, workdays, oauth, fetch }) {
  const period = client.retainer_period || defaultRetainerPeriod;
  const base = { client: client.slug, hours: client.retainer_hours ?? null, period };
  if (!client.retainer_hours) return { ...base, configured: false, available: false, reason: 'No retainer is set for this client' };
  const unavailable = (reason) => ({ ...base, configured: true, available: false, reason });
  if (!client.biz_client_id) return unavailable('Tie this client to a Biz client to read its time');
  if (!credentials.biz.length) return unavailable('Connect Biz under Accounts to read the time logged for this client');
  const { start, end } = periodOf(period, today);
  let time;
  try {
    time = await readWithCredentials(credentials.biz, (token) => listBizOpenTime(token, { clientId: client.biz_client_id, from: start, to: end }, { oauth, fetch }), { what: 'Biz' });
  } catch (error) {
    return unavailable(error.message);
  }
  return {
    ...base, configured: true, available: true, biz_client_id: client.biz_client_id, entries: time.entries, billable_minutes: time.billable_minutes,
    ...retainerPace({ retainerHours: client.retainer_hours, period, usedMinutes: time.minutes, today, workdays })
  };
}

// Behind pace first (the furthest behind first), then the ones heading for an overrun (over already first), then on track, then the
// ones Biz could not say anything about; a name settles a tie.
const rank = (item) => (!item.available ? 3 : item.over ? 1 : item.pace === 'behind' ? 0 : item.pace === 'ahead' ? 1 : 2);
const shortfall = (item) => (item.available ? item.expected_minutes - item.used_minutes : 0);

/** The overview's items in order. */
export function sortRetainers(items) {
  return [...items].sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? shortfall(b) - shortfall(a) : 0)
    || (rank(a) === 1 ? (b.projected_minutes / b.retainer_minutes) - (a.projected_minutes / a.retainer_minutes) : 0)
    || a.client_name.localeCompare(b.client_name));
}

/** Every unarchived client with a retainer, read from Biz together, in the order above, each with its `warning` (see `retainerWarning`). */
export async function readRetainers(clients, context) {
  const items = await Promise.all(clients.filter((client) => client.retainer_hours).map(async (client) => {
    const read = await readRetainer(client, context);
    return { ...read, client_name: client.name, client_color: client.color ?? null, client_id: client.id, warning: read.available ? retainerWarning(read) : null };
  }));
  return sortRetainers(items);
}
