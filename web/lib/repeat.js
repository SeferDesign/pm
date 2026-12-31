// The choices of a task's repeat and of when it shows, in words, and the schedule the API takes for them (api/src/schedules.js).

const date = (day) => new Date(`${day}T12:00:00`);
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

export const units = ['day', 'week', 'month', 'year'];

const presets = {
  daily: { every: 1, unit: 'day', from: 'due' },
  weekdays: { every: 1, unit: 'weekday', from: 'due' },
  weekly: { every: 1, unit: 'week', from: 'due' },
  fortnightly: { every: 2, unit: 'week', from: 'due' },
  monthly: { every: 1, unit: 'month', from: 'due' },
  yearly: { every: 1, unit: 'year', from: 'due' }
};

/** The menu's choices for a series due on `due`: "Weekly on Monday", "Monthly on the 28th"… */
export function repeatChoices(due) {
  const day = date(due);
  const weekday = day.toLocaleDateString('en-US', { weekday: 'long' });
  const short = day.toLocaleDateString('en-US', { weekday: 'short' });
  const monthDay = day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  // The third is what a narrow column shows once chosen.
  return [
    ['daily', 'Daily'], ['weekdays', 'Weekdays'], ['weekly', `Weekly on ${weekday}`, `Weekly, ${short}`], ['fortnightly', `Every 2 weeks on ${weekday}`, `2 weeks, ${short}`],
    ['monthly', `Monthly on the ${ordinal(day.getDate())}`, `Monthly, ${ordinal(day.getDate())}`], ['yearly', `Yearly on ${monthDay}`, `Yearly, ${monthDay}`],
    ['custom', 'Custom…', 'Custom'], ['done', 'After it’s done…', 'After done']
  ].map(([value, label, brief]) => ({ value, label, brief: brief ?? label }));
}

/** Which choice a rule is: a preset, `custom` (another interval), `done` (after it is finished) or `none`. */
export function repeatKey(rule) {
  if (!rule) return 'none';
  if (rule.from === 'done') return 'done';
  return Object.keys(presets).find((key) => presets[key].unit === rule.unit && presets[key].every === rule.every) || 'custom';
}

/** The rule a choice stands for. `custom` and `done` start from the rule there was, else 2 weeks. */
export function ruleFor(key, rule) {
  if (key === 'none') return null;
  if (presets[key]) return { ...presets[key] };
  const unit = rule && units.includes(rule.unit) ? rule.unit : 'week';
  // A custom interval starts at one no preset has, so the choice stays Custom.
  return key === 'done' ? { every: rule?.every ?? 2, unit, from: 'done' } : { every: Math.max(rule?.every ?? 3, 3), unit, from: 'due' };
}

/** When a task of a series first shows: at once (null), on its due day (0) or some days before. */
export function showChoices(current) {
  const days = [0, 1, 3, 7, 14];
  if (typeof current === 'number' && !days.includes(current)) days.push(current);
  const label = (n) => (n === 0 ? 'On the due day' : n % 7 === 0 ? `${n / 7} ${n === 7 ? 'week' : 'weeks'} before` : `${n} ${n === 1 ? 'day' : 'days'} before`);
  return [{ value: 'now', label: 'Right away' }, ...days.sort((a, b) => a - b).map((n) => ({ value: String(n), label: label(n) }))];
}

export const showValue = (days) => (days === null || days === undefined ? 'now' : String(days));
export const showDays = (value) => (value === 'now' ? null : Number(value));

export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A row's words for a repeating task: how often, for one made in pm; a source's own repeat is only said to be one. */
export function repeatMarkText(task) {
  if (!task.recurring || task.state === 'done') return null;
  return (task.source === 'pm' && task.recurring_label) || 'Recurring';
}

/** "AI research": the agent still to start by itself on the task's due day, or null. */
export function agentMarkText(task) {
  const agent = task.due_agent;
  if (!agent?.pending || task.state === 'done') return null;
  return `AI ${{ research: 'research', design: 'design' }[agent.type] || 'coding'}`;
}

/**
 * A row's date with the time that agent starts: "9 AM on Dec 20", "9 AM today"; the time alone where the row says no day. With no agent
 * to come, the date as it is. `clock` writes a time the reader's way.
 */
export function agentDateText(task, date, clock) {
  if (!agentMarkText(task)) return date;
  const time = clock(task.due_agent.time);
  if (!date) return time;
  return /^(today|tomorrow|yesterday)$/i.test(date) ? `${time} ${date.toLowerCase()}` : `${time} on ${date}`;
}
