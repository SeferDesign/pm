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
  rules.push({ id: 'meetings', text: `A calendar event blocks its time, with ${settings.buffer_minutes} minutes of room around it and between blocks. Calendars you set to ignore are never read.` });
  rules.push({ id: 'free', text: 'An event marked Free does not block time: it still shows on the calendar, but work can be booked over it. Declined events, all-day notes (holidays, birthdays) and events pm created do not block either; out-of-office days do.' });
  rules.push({
    id: 'lunch',
    text: settings.lunch_minutes > 0
      ? `If no event with "lunch" in its name falls between ${at(settings.lunch_start)} and ${at(settings.lunch_end)}, ${settings.lunch_minutes} minutes are kept clear for lunch, as near the middle of that time as your calendar allows.`
      : 'No time is kept clear for lunch.'
  });
  rules.push({ id: 'blocks', text: `Blocks are ${settings.min_block_minutes} to ${settings.max_block_minutes} minutes; longer work is split. A task with no estimate and no subtasks is given ${settings.default_task_minutes} minutes, stretched to as many as ${settings.task_minutes_max} or squeezed to as few as ${settings.task_minutes_min} to fit the gap it goes in. At most ${settings.max_focus_minutes} minutes of tasks go in a day.` });
  rules.push({ id: 'rank', text: 'Tasks are ranked: overdue or missed plans first, then tasks planned for or due in the range, tasks in progress, and focus tasks, with a bonus for priority. Tasks blocked by an open task rank lower, and are left out unless they would score well anyway. Done tasks and pull requests are left out.' });
  rules.push({ id: 'due', text: 'A task is never planned after its due day unless it is already late.' });
  rules.push({ id: 'plan_by', text: settings.plan_by === 'task' ? 'Each task gets its own block.' : 'A block is time on a client project, named "Client - project", with its tasks listed under it.' });
  rules.push({ id: 'valid', text: 'A block outside free time, or overlapping another, is dropped, whoever proposed it.' });
  rules.push({
    id: 'ai',
    text: settings.use_claude
      ? `AI proposes the plan within these rules${settings.preferences ? `, and follows your preferences: "${settings.preferences.length > 160 ? `${settings.preferences.slice(0, 160)}…` : settings.preferences}"` : ''}. If it is not available, or its plan does not fit, the rule-based plan stays.`
      : 'AI is off: pm plans with these rules alone.'
  });
  if (settings.auto_day || settings.auto_week) {
    const parts = [
      settings.auto_day && settings.auto_day_days.length ? `plans the next working day on ${dayList(settings.auto_day_days)} at ${at(settings.auto_day_time)}` : null,
      settings.auto_week ? `plans next week on ${dayNames[settings.auto_week_day]} at ${at(settings.auto_week_time)}` : null
    ].filter(Boolean);
    if (parts.length) rules.push({ id: 'auto', text: `pm ${parts.join(' and ')}, as a proposal for you to review: a day or week that already has a plan is adjusted, never replaced, and what changed is noted on it.` });
  }
  rules.push({ id: 'booking', text: 'Nothing reaches your calendar until you approve and book the plan.' });
  return rules;
}
