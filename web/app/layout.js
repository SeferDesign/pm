import { getApiData, getLinks, requestLocale } from '../lib/api.js';
import { LocaleProvider } from '../components/LocaleProvider.js';
import AppShell from '../components/AppShell.js';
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
  const [links, session, locale] = await Promise.all([getLinks(), getApiData('/auth/session'), requestLocale()]);
  // Only asked of someone signed in, and the sidebar simply opens unfolded if it cannot be read.
  const preferences = session.data?.user ? await getApiData('/preferences') : {};
  return (
    <html lang="en">
      <body>
        <LocaleProvider locale={locale}>
          <AppShell version={process.env.APP_VERSION || 'dev'} notes={links} user={session.data?.user ?? null} brand={brand()} foldedSections={preferences.data?.collapsed_sections ?? []}>{children}</AppShell>
        </LocaleProvider>
        <Toaster />
        <RepoChooser />
      </body>
    </html>
  );
}
