'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import CalendarPicker from './CalendarPicker.js';
import { FolderKanban, ListTodo, Utensils } from 'lucide-react';
import { ConnectButton } from './AccountButtons.js';
import { RichSelect, Button, Input, Textarea } from '@seferdesign/ui';
import PlanRules from './PlanRules.js';
import { useLocale } from './LocaleProvider.js';
import { clock, parseClock } from '../lib/plan.js';

const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
// The API numbers days like JavaScript: 0 is Sunday, 1 is Monday.
const weekdayNumbers = [1, 2, 3, 4, 5, 6, 0];
// Plan ahead's weekdays, Monday first (the API's numbers: 0 is Sunday).
const weekdayLong = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 0: 'Sunday' };
const breakText = (breaks, locale) => breaks.map((item) => `${clock(item.start, locale)}-${clock(item.end, locale)}`).join(', ');

/** "12pm-12:45pm" (or 12:00-12:45) for each break; the API reads either way of writing a time. */
function parseBreaks(text) {
  return text.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const start = parseClock(part.split(/\s*[-–]\s*/)[0] || '');
    const end = parseClock(part.split(/\s*[-–]\s*/)[1] || '');
    if (!start || !end) throw new Error(`"${part}" is not a break like 12pm-12:45pm`);
    return { start, end };
  });
}

export default function PlanSettings({ settings, calendars, target }) {
  const router = useRouter();
  const locale = useLocale();
  const [values, setValues] = useState({ ...settings, breaks: breakText(settings.breaks || [], locale), model: settings.claude_model || '', timezone: settings.timezone || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const list = calendars;
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));
  const number = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value === '' ? '' : Number(event.target.value) }));
  const toggleAutoDay = (day) => setValues((previous) => ({ ...previous, auto_day_days: previous.auto_day_days.includes(day) ? previous.auto_day_days.filter((item) => item !== day) : [...previous.auto_day_days, day].sort((a, b) => a - b) }));
  const toggleDay = (day) => setValues((previous) => ({ ...previous, workdays: previous.workdays.includes(day) ? previous.workdays.filter((item) => item !== day) : [...previous.workdays, day].sort((a, b) => a - b) }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/planning/settings', {
        method: 'PATCH',
        body: {
          work_start: values.work_start, work_end: values.work_end, workdays: values.workdays, breaks: parseBreaks(values.breaks),
          lunch_minutes: values.lunch_minutes, lunch_start: values.lunch_start, lunch_end: values.lunch_end, show_free_time: values.show_free_time !== false,
          buffer_minutes: values.buffer_minutes, default_task_minutes: values.default_task_minutes, task_minutes_min: values.task_minutes_min, task_minutes_max: values.task_minutes_max, min_block_minutes: values.min_block_minutes,
          max_block_minutes: values.max_block_minutes, max_focus_minutes: values.max_focus_minutes, plan_by: values.plan_by, use_claude: values.use_claude,
          auto_day: values.auto_day, auto_day_days: values.auto_day_days, auto_day_time: values.auto_day_time, auto_week: values.auto_week, auto_week_day: Number(values.auto_week_day), auto_week_time: values.auto_week_time,
          claude_model: values.model || null, preferences: values.preferences, event_prefix: values.event_prefix, app_url: values.app_url || '', timezone: values.timezone || null
        }
      });
      toast.success('Saved');
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  // `help` is a tooltip.
  const field = (label, control, help) => (
    <label className="form-field" title={help}>
      <span className="form-label">{label}</span>
      {control}
    </label>
  );

  return (
    <form onSubmit={submit} className="grid max-w-3xl gap-8">
      <PlanRules rules={settings.rules} settingsLink={false} defaultOpen />
      <section className="form-section">
        <h2>Your work day</h2>
        <div className="record-form">
          {field('Starts', <Input type="time" value={values.work_start} onChange={set('work_start')} required />)}
          {field('Ends', <Input type="time" value={values.work_end} onChange={set('work_end')} required />)}
          <div className="form-field form-field-wide">
            <span className="form-label">Work days</span>
            <div className="flex flex-wrap gap-3">
              {weekdayNumbers.map((day, index) => (
                <label key={day} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={values.workdays.includes(day)} onChange={() => toggleDay(day)} /> {weekdayNames[index]}</label>
              ))}
            </div>
          </div>
          {field('Breaks', <Input value={values.breaks} onChange={set('breaks')} placeholder="12pm-12:45pm" />, 'Never planned over. start-end, comma-separated.')}
          {field('Lunch', (
            <RichSelect aria-label="Lunch length" value={String(values.lunch_minutes)} onValueChange={(value) => setValues((previous) => ({ ...previous, lunch_minutes: Number(value) }))}
              options={[...new Set([0, 30, 45, 60, values.lunch_minutes])].sort((a, b) => a - b).map((minutes) => ({ value: String(minutes), label: minutes === 0 ? 'None' : minutes === 60 ? '1h' : `${minutes}m`, icon: <Utensils /> }))} />
          ), 'Used when your calendar has no “lunch”.')}
          {field('Lunch window', (
            <div className="flex items-center gap-2">
              <Input type="time" aria-label="Lunch window starts" value={values.lunch_start} onChange={set('lunch_start')} required />
              <span className="text-sm text-muted-foreground">to</span>
              <Input type="time" aria-label="Lunch window ends" value={values.lunch_end} onChange={set('lunch_end')} required />
            </div>
          ))}
          <div className="form-field form-field-wide">
            <label className="flex items-center gap-2 text-sm font-medium" title="Show unscheduled stretches in Today’s combined view"><input type="checkbox" checked={values.show_free_time !== false} onChange={set('show_free_time')} /> Show free time</label>
          </div>
          {field('Time zone', <Input value={values.timezone} onChange={set('timezone')} placeholder="America/Chicago" />, 'Blank uses the server’s time zone.')}
        </div>
      </section>

      <section className="form-section">
        <h2>Blocks</h2>
        <div className="record-form">
          {field('Plan by', (
            <RichSelect aria-label="Plan by" value={values.plan_by || 'project'} onValueChange={(value) => setValues((previous) => ({ ...previous, plan_by: value }))}
              options={[{ value: 'project', label: 'Project', icon: <FolderKanban /> }, { value: 'task', label: 'Task', icon: <ListTodo /> }]} />
          ), 'Default for new plans.')}
          {field('Gap between blocks (minutes)', <Input type="number" min={0} max={120} value={values.buffer_minutes} onChange={number('buffer_minutes')} />)}
          {field('Time for a task without an estimate (minutes)', <Input type="number" min={5} max={480} value={values.default_task_minutes} onChange={number('default_task_minutes')} />, 'For tasks with no estimate or subtasks.')}
          {field('Shortest (minutes)', <Input type="number" min={5} max={480} value={values.task_minutes_min} onChange={number('task_minutes_min')} />)}
          {field('Longest (minutes)', <Input type="number" min={5} max={480} value={values.task_minutes_max} onChange={number('task_minutes_max')} />)}
          {field('Shortest block (minutes)', <Input type="number" min={5} max={240} value={values.min_block_minutes} onChange={number('min_block_minutes')} />)}
          {field('Longest block (minutes)', <Input type="number" min={15} max={480} value={values.max_block_minutes} onChange={number('max_block_minutes')} />)}
          {field('Most planned in a day (minutes)', <Input type="number" min={30} max={1440} value={values.max_focus_minutes} onChange={number('max_focus_minutes')} />, 'Keeps a day from being packed solid.')}
          {field('pm address for event links', <Input value={values.app_url || ''} onChange={set('app_url')} placeholder="https://your-mac.tailnet.ts.net:8443" />, 'Used for project links in planned events. Blank uses pm’s public address.')}
          {field('Prefix for events', <Input value={values.event_prefix} onChange={set('event_prefix')} placeholder="pm: " />, 'Added to the title of events pm creates.')}
        </div>
      </section>

      <section className="form-section" id="plan-ahead">
        <h2>Plan ahead</h2>
        <div className="record-form">
          <label className="form-field-wide flex items-center gap-2" title="Proposals only; days you planned yourself are left alone">
            <input type="checkbox" checked={values.auto_day} onChange={set('auto_day')} />
            <span className="form-label">Plan the next working day automatically</span>
          </label>
          <div className="form-field form-field-wide">
            <span className="form-label">Plan on</span>
            <div className="flex flex-wrap gap-3">
              {weekdayNumbers.map((day, index) => (
                <label key={day} className="flex items-center gap-1.5 text-sm"><input type="checkbox" disabled={!values.auto_day} checked={values.auto_day_days.includes(day)} onChange={() => toggleAutoDay(day)} /> {weekdayNames[index]}</label>
              ))}
            </div>
          </div>
          {field('Time of day', <Input type="time" aria-label="Time to plan the next day" value={values.auto_day_time} onChange={set('auto_day_time')} disabled={!values.auto_day} required />)}
          <label className="form-field-wide flex items-center gap-2">
            <input type="checkbox" checked={values.auto_week} onChange={set('auto_week')} />
            <span className="form-label">Plan next week automatically</span>
          </label>
          {field('Week planned on', (
            <select className="form-select w-40" aria-label="Day to plan next week on" value={values.auto_week_day} onChange={set('auto_week_day')} disabled={!values.auto_week}>
              {weekdayNumbers.map((day) => <option key={day} value={day}>{weekdayLong[day]}</option>)}
            </select>
          ))}
          {field('Time of day', <Input type="time" aria-label="Time to plan next week" value={values.auto_week_time} onChange={set('auto_week_time')} disabled={!values.auto_week} required />)}
          <Link href="/settings/account/notifications" className="form-field-wide w-fit text-sm underline underline-offset-4">Notification settings</Link>
        </div>
      </section>

      <section className="form-section">
        <h2>AI</h2>
        <div className="record-form">
          <label className="form-field-wide flex items-center gap-2" title="Claude, through your subscription and claude -p on your Mac (needs the Mac helper). It sees event and task titles and times. Off: rules only.">
            <input type="checkbox" checked={values.use_claude} onChange={set('use_claude')} />
            <span className="form-label">Let AI propose plans</span>
          </label>
          {field('Model', <Input value={values.model} onChange={set('model')} placeholder="Default" />, 'Such as sonnet or opus. Blank for default.')}
          <label className="form-field form-field-wide">
            <span className="form-label">Your preferences</span>
            <Textarea rows={3} value={values.preferences} onChange={set('preferences')} placeholder="Deep work in the morning. Keep Friday afternoon light. Never start before 9 on Mondays." />
          </label>
        </div>
      </section>

      <section className="form-section" id="calendars">
        <h2>Calendars</h2>
        {list.length ? (
          <>
            <CalendarPicker key={list.map((calendar) => calendar.id).join(',')} calendars={list} target={target} />
          </>
        ) : <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-muted-foreground">No calendars yet.</p><ConnectButton provider="google" returnTo="/plan/settings" /></div>}
      </section>

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="form-actions"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>
    </form>
  );
}
