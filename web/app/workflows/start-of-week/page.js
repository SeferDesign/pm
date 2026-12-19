import { redirect } from 'next/navigation';

// Start of Week is part of Week now (SDC-281). Old links, bookmarks and the launcher keep working.
export default async function StartOfWeekPage({ searchParams }) {
  const params = await searchParams;
  redirect(/^\d{4}-\d{2}-\d{2}$/.test(params.week || '') ? `/week?week=${params.week}` : '/week');
}
