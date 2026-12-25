import { redirect } from 'next/navigation';

// Add client is a dialog over Clients; this keeps links to it working.
export default async function NewClientPage({ searchParams }) {
  const { name } = await searchParams;
  redirect(`/clients?add=true${name ? `&name=${encodeURIComponent(name)}` : ''}`);
}
