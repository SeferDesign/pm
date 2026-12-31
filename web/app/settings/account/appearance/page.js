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
      <h2 className="text-[0.78125rem] font-semibold text-muted-foreground">Appearance</h2>
      <div className="grid gap-2" title="This browser only">
        <span id="theme-label" className="text-sm font-medium">Theme</span>
        <ThemeSwitch app="pm" initial={theme} />
      </div>
      <h3 className="border-t border-divider pt-4 text-[0.78125rem] font-semibold text-muted-foreground" title="Shown in task lists, on all your devices">Tasks</h3>
      <div className="grid gap-1">
        <h4 className="text-sm font-medium">Preview</h4>
        <TaskPreviewSettings sample={<TaskSample />} />
      </div>
    </section>
  );
}
