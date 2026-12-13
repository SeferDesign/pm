import { notFound } from 'next/navigation';
import OpenInApp from '../../../components/OpenInApp.js';
import { appLinkFor, fallbackFor } from '../../../lib/open-in-app.js';

export const metadata = { title: 'Open pm', robots: { index: false } };

// A public page (see proxy.js): it reveals nothing, it only passes you on to the app or to the page named in `to`.
export default async function OpenPage({ params, searchParams }) {
  const [{ path }, { to }] = await Promise.all([params, searchParams]);
  const appLink = appLinkFor(path);
  if (!appLink) notFound();
  return <OpenInApp appLink={appLink} webLink={fallbackFor(to)} />;
}
