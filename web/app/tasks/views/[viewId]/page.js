import { redirect } from 'next/navigation';
import { getApiData } from '../../../../lib/api.js';
import Notice from '../../../../components/Notice.js';
import TasksView from '../../../../components/TasksView.js';

async function findView(params) {
  const { viewId } = await params;
  const preferences = await getApiData('/preferences');
  return { error: preferences.error, view: preferences.data?.saved_views?.find((item) => item.id === viewId) };
}

export async function generateMetadata({ params }) {
  const { view } = await findView(params);
  return { title: view?.name ?? 'Tasks' };
}

/** A saved view of Tasks, as a page of its own. */
export default async function TaskViewPage({ params }) {
  const { error, view } = await findView(params);
  if (error) return <Notice>{error}</Notice>;
  // Deleted, here or on another device.
  if (!view) redirect('/tasks');
  return <TasksView view={view} />;
}
