import { cookies } from 'next/headers';
import { getApiData, requestLocale } from '../lib/api.js';
import { themeCookie, themeOf } from '../lib/theme.js';
import { LocaleProvider } from '../components/LocaleProvider.js';
import AppShell from '../components/AppShell.js';
import { TaskPreviewProvider } from '../components/TaskPreview.js';
import RepoChooser from '../components/RepoChooser.js';
import { Toaster } from '../components/ui/sonner.js';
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
  const [session, locale] = await Promise.all([getApiData('/auth/session'), requestLocale()]);
  // Only asked of someone signed in, and the sidebar simply opens unfolded if it cannot be read.
  const preferences = session.data?.user ? await getApiData('/preferences') : {};
  const theme = themeOf((await cookies()).get(themeCookie)?.value);
  return (
    <html lang="en" data-theme={theme === 'system' ? undefined : theme}>
      <body>
        <LocaleProvider locale={locale}>
          <TaskPreviewProvider preview={preferences.data?.task_preview}>
            <AppShell version={process.env.APP_VERSION || 'dev'} user={session.data?.user ?? null} brand={brand()} foldedSections={preferences.data?.collapsed_sections ?? []}>{children}</AppShell>
          </TaskPreviewProvider>
        </LocaleProvider>
        <Toaster />
        <RepoChooser />
      </body>
    </html>
  );
}
