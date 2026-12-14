import { cookies } from 'next/headers';
import FreeTimeSwitch from '../../../../components/FreeTimeSwitch.js';
import ThemeSwitch from '../../../../components/ThemeSwitch.js';
import { freeTimeCookie, freeTimeOn, themeCookie, themeOf } from '../../../../lib/theme.js';

export const metadata = { title: 'Appearance' };

export default async function AppearanceSettingsPage() {
  const jar = await cookies();
  const theme = themeOf(jar.get(themeCookie)?.value);
  const freeTime = freeTimeOn(jar.get(freeTimeCookie)?.value);
  return (
    <section className="grid max-w-3xl gap-4">
      <div className="grid gap-1">
        <h2 className="text-lg font-semibold">Appearance</h2>
        <p className="text-sm text-muted-foreground">How pm looks in this browser. The Mac and iOS apps have their own setting.</p>
      </div>
      <div className="grid gap-2">
        <span id="theme-label" className="text-sm font-medium">Theme</span>
        <ThemeSwitch initial={theme} />
        <p className="text-sm text-muted-foreground">System follows your device&apos;s light or dark setting.</p>
      </div>
      <div className="grid gap-1">
        <FreeTimeSwitch initial={freeTime} />
        <p className="text-sm text-muted-foreground">Today&apos;s combined view fills in the stretches of the working day with nothing scheduled (not drawn to scale), so you can see where there is room.</p>
      </div>
    </section>
  );
}
