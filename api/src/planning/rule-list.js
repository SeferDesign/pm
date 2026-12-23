// The rules a plan follows, in plain words, worked out from the planning settings so the list is always the one in force.
// Shown on the plan, in the planning settings, and in the Apple app.
import { clockLabel } from './time.js';

const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Mon to Fri", "Mon, Wed and Fri". */
function dayList(days) {
  const names = days.map((day) => dayNames[day].slice(0, 3));
  const run = days.every((day, index) => index === 0 || day === days[index - 1] + 1);
  if (names.length > 2 && run) return `${names[0]} to ${names.at(-1)}`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || 'no days';
}

/** [{ id, text }]: one line per rule, for the settings given. */
export function describeRules(settings, locale = 'en-US') {
  const at = (time) => clockLabel(time, locale);
  const rules = [
    { id: 'hours', text: `Work is planned on ${dayList(settings.workdays)}, from ${at(settings.work_start)} to ${at(settings.work_end)}.` }
  ];
  if (settings.breaks.length) rules.push({ id: 'breaks', text: `Never planned over: ${settings.breaks.map((item) => `${item.label} ${at(item.start)} to ${at(item.end)}`).join(', ')}.` });
  rules.push({ id: 'meetings', text: `Events block their time, plus ${settings.buffer_minutes} minutes around them and between blocks. Ignored calendars are never read.` });
  rules.push({ id: 'free', text: 'Free, declined and all-day events (holidays, birthdays) and pm’s own events don’t block time. Out-of-office does.' });
  rules.push({
    id: 'lunch',
    text: settings.lunch_minutes > 0
      ? `${settings.lunch_minutes} minutes are kept for lunch between ${at(settings.lunch_start)} and ${at(settings.lunch_end)}, unless an event named "lunch" is there.`
      : 'No time is kept clear for lunch.'
  });
  rules.push({ id: 'blocks', text: `Blocks are ${settings.min_block_minutes} to ${settings.max_block_minutes} minutes; longer work is split. Unestimated tasks get ${settings.default_task_minutes} minutes (${settings.task_minutes_min} to ${settings.task_minutes_max} to fit a gap). At most ${settings.max_focus_minutes} minutes of tasks a day.` });
  rules.push({ id: 'rank', text: 'Ranked: overdue, then planned or due, in progress and focus, with a priority bonus. Blocked tasks rank lower; done tasks and pull requests are left out.' });
  rules.push({ id: 'due', text: 'Nothing is planned after its due day unless already late.' });
  rules.push({ id: 'plan_by', text: settings.plan_by === 'task' ? 'Each task gets its own block.' : 'Blocks are per project ("Client - project"), listing their tasks.' });
  rules.push({ id: 'valid', text: 'Blocks outside free time or overlapping are dropped.' });
  rules.push({
    id: 'ai',
    text: settings.use_claude
      ? `AI proposes the plan within these rules${settings.preferences ? `, and follows your preferences: "${settings.preferences.length > 160 ? `${settings.preferences.slice(0, 160)}…` : settings.preferences}"` : ''}. Otherwise the rules’ plan stays.`
      : 'AI is off: rules only.'
  });
  if (settings.auto_day || settings.auto_week) {
    const parts = [
      settings.auto_day && settings.auto_day_days.length ? `plans the next working day on ${dayList(settings.auto_day_days)} at ${at(settings.auto_day_time)}` : null,
      settings.auto_week ? `plans next week on ${dayNames[settings.auto_week_day]} at ${at(settings.auto_week_time)}` : null
    ].filter(Boolean);
    if (parts.length) rules.push({ id: 'auto', text: `pm ${parts.join(' and ')}, as a proposal. Existing plans are adjusted, not replaced.` });
  }
  rules.push({ id: 'booking', text: 'Nothing is booked until you approve.' });
  return rules;
}
