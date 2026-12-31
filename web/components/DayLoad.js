import { getApiData, query } from '../lib/api.js';

const hours = (minutes) => `${Math.round(minutes / 6) / 10}h`;

/** How full a day is ("5h of 6h", or "2h over"), beside its date, or the holiday it is. Nothing on a day off or an older server. */
export default async function DayLoad({ day }) {
  const { data } = await getApiData(`/capacity${query({ from: day, to: day })}`);
  const entry = data?.days?.find((item) => item.day === day);
  if (!entry) return null;
  if (entry.holiday) return <span>, {entry.holiday}</span>;
  if (!entry.capacity_minutes) return null;
  // Over is the one figure that matters then.
  return entry.over_minutes > 0 ? <span className="ml-3 text-warning">{hours(entry.over_minutes)} over</span> : <span>, {hours(entry.planned_minutes)} of {hours(entry.capacity_minutes)}</span>;
}
