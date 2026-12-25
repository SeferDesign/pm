import { redirect } from 'next/navigation';

/** Accounts are on the Sources page. What a sign-in came back with goes along. */
export default async function AccountsPage({ searchParams }) {
  const query = new URLSearchParams(await searchParams).toString();
  redirect(query ? `/connections/sources?${query}` : '/connections/sources');
}
