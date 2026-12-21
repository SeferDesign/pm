'use client';

import { useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { colors } from '@seferdesign/brand';
import { themeCookie, themeOptions } from '../lib/theme.js';
import { cn } from '../lib/utils.js';

const icons = { light: Sun, dark: Moon, system: Monitor };

/** pm's roles in one mode as CSS variables, so a sample is drawn in that mode whatever the page is in. */
const sampleStyle = (mode) => ({ colorScheme: mode, ...Object.fromEntries(Object.entries(colors('pm', mode)).map(([role, value]) => [`--${role}`, value])) });

/** Light | Dark | System. The choice applies at once (`data-theme` on <html>, none for the system's) and is kept in a cookie for a year. */
export default function ThemeSwitch({ initial }) {
  const [theme, setTheme] = useState(initial);
  const choose = (next) => {
    setTheme(next);
    const root = document.documentElement;
    if (next === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', next);
    document.cookie = next === 'system'
      ? `${themeCookie}=; path=/; max-age=0; samesite=lax`
      : `${themeCookie}=${next}; path=/; max-age=31536000; samesite=lax`;
  };
  return (
    <div className="grid gap-3">
    <div role="radiogroup" aria-label="Theme" className="inline-flex w-fit rounded-md border border-border p-0.5">
      {themeOptions.map(([value, label]) => {
        const Icon = icons[value];
        return (
          <button key={value} type="button" role="radio" aria-checked={theme === value} onClick={() => choose(value)}
            className={cn('inline-flex items-center gap-1.5 rounded px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', theme === value ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>
            <Icon className="size-3.5" aria-hidden="true" />{label}
          </button>
        );
      })}
    </div>
    <div className="flex flex-wrap gap-3" aria-hidden="true">
      {[['light', 'Light'], ['dark', 'Dark']].map(([mode, label]) => <ThemeSample key={mode} mode={mode} label={label} chosen={theme === 'system' || theme === mode} />)}
    </div>
    </div>
  );
}

/** A small made-up window drawn in one theme (its own colours, whatever the page is in), so the choice can be judged before it is made. The one(s) in use are outlined. */
function ThemeSample({ mode, label, chosen }) {
  return (
    <div className="grid gap-1">
      <div style={sampleStyle(mode)} className={cn('flex h-24 w-40 overflow-hidden rounded-lg border bg-background text-foreground', chosen ? 'border-ring ring-2 ring-ring/40' : 'border-border')}>
        <div className="grid w-10 shrink-0 content-start gap-1.5 border-r border-sidebar-border bg-sidebar p-2">
          <span className="h-1.5 rounded-full bg-sidebar-primary" />
          <span className="h-1.5 rounded-full bg-muted-foreground/40" />
          <span className="h-1.5 rounded-full bg-muted-foreground/40" />
        </div>
        <div className="grid flex-1 content-start gap-1.5 p-2">
          <span className="h-2 w-16 rounded-full bg-foreground" />
          <div className="grid gap-1 rounded-md border border-border bg-card p-1.5">
            <div className="flex items-center gap-1.5"><span className="size-2 rounded-full border border-info" /><span className="h-1.5 w-14 rounded-full bg-card-foreground" /></div>
            <div className="flex items-center gap-1"><span className="h-2 w-8 rounded-full bg-info-soft" /><span className="h-2 w-6 rounded-full bg-warning-soft" /><span className="h-2 w-5 rounded-full bg-danger-soft" /></div>
          </div>
          <div className="grid gap-1 rounded-md border border-border bg-card p-1.5">
            <div className="flex items-center gap-1.5"><span className="size-2 rounded-full border border-success bg-success" /><span className="h-1.5 w-10 rounded-full bg-muted-foreground" /></div>
          </div>
        </div>
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}
