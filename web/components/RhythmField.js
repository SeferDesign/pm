'use client';

import { Moon, Sun, Sunrise } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { RichSelect } from '@seferdesign/ui';

// Monday first, as the week is laid out in pm. The numbers are the API's weekdays (0 is Sunday).
const weekdays = [[1, 'Mon', 'Monday'], [2, 'Tue', 'Tuesday'], [3, 'Wed', 'Wednesday'], [4, 'Thu', 'Thursday'], [5, 'Fri', 'Friday'], [6, 'Sat', 'Saturday'], [0, 'Sun', 'Sunday']];
const parts = [
  { value: 'all', label: 'All day', icon: <Sun /> },
  { value: 'morning', label: 'Mornings', icon: <Sunrise /> },
  { value: 'afternoon', label: 'Afternoons', icon: <Moon /> }
];

/**
 * A client's rhythm: the weekdays its work is planned on, each for the whole day or only the morning or the afternoon. `value` is the API's
 * list ([{ day }, { day, part }]) or empty for any day.
 */
export default function RhythmField({ value, onChange, 'aria-label': ariaLabel = 'Planned on' }) {
  const rhythm = Array.isArray(value) ? value : [];
  const entry = (day) => rhythm.find((item) => item.day === day);
  const toggle = (day) => onChange(entry(day) ? rhythm.filter((item) => item.day !== day) : [...rhythm, { day }].sort((a, b) => a.day - b.day));
  const setPart = (day, part) => onChange(rhythm.map((item) => (item.day === day ? (part === 'all' ? { day } : { day, part }) : item)));
  return (
    <div className="grid gap-2" role="group" aria-label={ariaLabel}>
      <div className="flex flex-wrap gap-1.5">
        {weekdays.map(([day, short, long]) => (
          <button key={day} type="button" aria-pressed={Boolean(entry(day))} aria-label={long} title={long} onClick={() => toggle(day)}
            className={cn('h-8 min-w-12 rounded-md border px-2 text-sm', entry(day) ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:text-foreground')}>
            {short}
          </button>
        ))}
      </div>
      {rhythm.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {rhythm.map((item) => (
            <div key={item.day} className="flex items-center gap-2 text-sm">
              <span className="w-9 text-muted-foreground">{weekdays.find(([day]) => day === item.day)[1]}</span>
              <RichSelect className="w-36" aria-label={`${weekdays.find(([day]) => day === item.day)[2]}: part of the day`} value={item.part || 'all'} onValueChange={(part) => setPart(item.day, part)} options={parts} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
