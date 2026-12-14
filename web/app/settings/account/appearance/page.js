import { cookies } from 'next/headers';
import ThemeSwitch from '../../../../components/ThemeSwitch.js';
import TaskSample from '../../../../components/TaskSample.js';
import { TaskPreviewSettings } from '../../../../components/TaskPreview.js';
import { themeCookie, themeOf } from '../../../../lib/theme.js';

export const metadata = { title: 'Appearance' };

export default async function AppearanceSettingsPage() {
  const theme = themeOf((await cookies()).get(themeCookie)?.value);
  return (
    <section className="grid max-w-3xl gap-4">
      <div className="grid gap-1">
        <h2 className="text-lg font-semibold">Appearance</h2>
        <p className="text-sm text-muted-foreground">How pm looks in this browser. The Mac and iOS apps have their own theme.</p>
      </div>
      <div className="grid gap-2">
        <span id="theme-label" className="text-sm font-medium">Theme</span>
        <ThemeSwitch initial={theme} />
        <p className="text-sm text-muted-foreground">System follows your device&apos;s light or dark setting.</p>
      </div>
      <div className="grid gap-1 border-t border-border pt-4">
        <h3 className="text-base font-semibold">Tasks</h3>
        <p className="text-sm text-muted-foreground">What a task shows in a list. These are saved with you, so the Mac and iOS apps show the same.</p>
      </div>
      <div className="grid gap-1">
        <h4 className="text-sm font-medium">Preview</h4>
        <TaskPreviewSettings sample={<TaskSample />} />
      </div>
    </section>
  );
}
