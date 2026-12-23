import { cookies } from 'next/headers';
import { themeCookie, themeOf } from '@seferdesign/brand';
import { ThemeSwitch } from '@seferdesign/ui';
import TaskSample from '../../../../components/TaskSample.js';
import { TaskPreviewSettings } from '../../../../components/TaskPreview.js';

export const metadata = { title: 'Appearance' };

export default async function AppearanceSettingsPage() {
  const theme = themeOf((await cookies()).get(themeCookie('pm'))?.value);
  return (
    <section className="grid max-w-3xl gap-4">
      <div className="grid gap-1">
        <h2 className="text-lg font-semibold">Appearance</h2>
        <p className="text-sm text-muted-foreground">This browser only.</p>
      </div>
      <div className="grid gap-2">
        <span id="theme-label" className="text-sm font-medium">Theme</span>
        <ThemeSwitch app="pm" initial={theme} />
        <p className="text-sm text-muted-foreground">System follows your device.</p>
      </div>
      <div className="grid gap-1 border-t border-border pt-4">
        <h3 className="text-base font-semibold">Tasks</h3>
        <p className="text-sm text-muted-foreground">Shown in task lists, on all your devices.</p>
      </div>
      <div className="grid gap-1">
        <h4 className="text-sm font-medium">Preview</h4>
        <TaskPreviewSettings sample={<TaskSample />} />
      </div>
    </section>
  );
}
