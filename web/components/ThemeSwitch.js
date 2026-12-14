'use client';

import { useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { themeCookie, themeOptions } from '../lib/theme.js';
import { cn } from '../lib/utils.js';

const icons = { light: Sun, dark: Moon, system: Monitor };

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
  );
}
