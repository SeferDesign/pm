import { cookies } from 'next/headers';
import { themeAttribute, themeCookie, themeOf } from '@seferdesign/brand';
import { getApiData, requestLocale, sessionToken } from '../lib/api.js';
import { readShellData } from '../lib/shell-data.js';
import { today } from '../lib/format.js';
import { sidebarViews } from '../lib/saved-views.js';
import { LocaleProvider } from '../components/LocaleProvider.js';
import AppShell from '../components/AppShell.js';
import { TaskPreviewProvider } from '../components/TaskPreview.js';
import RepoChooser from '../components/RepoChooser.js';
import ThreadReplyViewer from '../components/ThreadReplyViewer.js';
import TonightDialog from '../components/TonightDialog.js';
import { Toaster } from '@seferdesign/ui';
import './globals.css';

// Whose pm this is: BRAND_NAME and BRAND_LOGO (a path under web/public) in .env. Both are optional.
const brand = () => ({ name: process.env.BRAND_NAME?.trim() || '', logo: process.env.BRAND_LOGO?.trim() || '' });

export function generateMetadata() {
  const { name } = brand();
  const suffix = name ? `pm | ${name}` : 'pm';
  return {
    title: { default: suffix, template: `%s | ${suffix}` },
    description: 'Every client project, issue and task in one place, and a launchpad for the work.',
    icons: { icon: '/images/favicon.png' }
  };
}

export default async function RootLayout({ children }) {
  // Made-up demo data on a server with no real accounts (the local stack's default), see api/src/demo-data.js.
  const demo = ['1', 'true'].includes(process.env.DEMO_DATA || '');
  // The session and the preferences are asked for together (lib/shell-data.js); the sidebar simply opens unfolded if they cannot be
  // read. The page's own fetches do not wait for this: Next.js renders a page alongside its layout.
  const { session, locale, preferences, attentionCount, attentionProjects } = await readShellData({ get: getApiData, token: sessionToken, locale: requestLocale, today: today() });
  // The pinned projects, in the order they were pinned.
  const pins = preferences.data?.pinned_projects ?? [];
  const projects = pins.length ? (await getApiData('/projects?status=all')).data ?? [] : [];
  const pinned = pins.map((id) => projects.find((project) => project.id === id)).filter(Boolean).map(({ id, name, client_slug, client_color }) => ({ id, name, client_slug, client_color, count: attentionProjects[id] || 0 }));
  // Counted only when a view asks to be hidden while empty.
  const views = preferences.data?.saved_views ?? [];
  const counted = views.some((view) => view.hide_when_empty) ? (await getApiData(`/tasks/views?today=${today()}`)).data : undefined;
  const theme = themeOf((await cookies()).get(themeCookie('pm'))?.value);
  return (
    <html lang="en" data-theme={themeAttribute(theme)}>
      <body>
        <LocaleProvider locale={locale}>
          <TaskPreviewProvider preview={preferences.data?.task_preview}>
            <AppShell version={process.env.APP_VERSION || 'dev'} readOnly={['1', 'true'].includes(process.env.SOURCES_READ_ONLY || '') || demo} demo={demo} user={session.data?.user ?? null} brand={brand()} savedViews={sidebarViews(views, counted)} attentionCount={attentionCount} pinned={pinned}>{children}</AppShell>
          </TaskPreviewProvider>
        </LocaleProvider>
        <Toaster />
        <RepoChooser />
        <ThreadReplyViewer />
        <TonightDialog />
      </body>
    </html>
  );
}
