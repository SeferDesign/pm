import { redirect } from 'next/navigation';
import TasksView from '../../components/TasksView.js';

export const metadata = { title: 'Tasks' };

export default async function TasksPage({ searchParams }) {
  const params = await searchParams;
  // A view had this address before it had a page of its own.
  if (params.view) redirect(`/tasks/views/${encodeURIComponent(params.view)}`);
  return <TasksView params={params} />;
}
