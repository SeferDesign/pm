import { getApiData, query } from '../lib/api.js';
import CapacityWarning from './CapacityWarning.js';

/**
 * The overbooked days and weeks between `from` and `to`, as a warning. `day` narrows it to one day (and its week) and `week` to one
 * week (a Monday). `said` is a day whose load the page already
 * shows: its warning is left out unless it can push work. Says nothing when the API does not know the question (an older server) or nothing is overbooked.
 */
export default async function CapacityBanner({ from, to, day = null, week = null, said = null }) {
  const { data } = await getApiData(`/capacity${query({ from, to })}`);
  if (!data?.warnings) return null;
  const warnings = data.warnings.filter((warning) => (day ? warning.day === day || warning.week_start === weekOf(day, data) : true) && (week ? warning.week_start === week : true) && !(said && warning.kind !== 'week' && warning.day === said && !warning.moves?.length));
  return <CapacityWarning warnings={warnings} />;
}

/** The Monday of the week a day is in, as the report lists its weeks. */
const weekOf = (day, data) => data.weeks.find((week) => week.start <= day && day <= week.end)?.start;
