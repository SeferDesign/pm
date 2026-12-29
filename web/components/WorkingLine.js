import Link from 'next/link';
import { Contrast } from 'lucide-react';
import { getApiData, query } from '../lib/api.js';

/** Today's last line: how many tasks the AI is working on, and in which projects. It opens Needs Me, where they are listed. */
export default async function WorkingLine({ day }) {
  const { data } = await getApiData(`/attention${query({ today: day })}`);
  const working = data?.working || [];
  if (!working.length) return null;
  const projects = [...new Set(working.map((item) => item.task.project_name).filter(Boolean))];
  return (
    <Link href="/attention" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-divider pt-4 text-sm text-muted-foreground hover:text-foreground">
      <Contrast className="size-4 shrink-0 text-warning" aria-hidden="true" />
      <span>AI is working on {working.length} {working.length === 1 ? 'task' : 'tasks'}</span>
      {projects.length ? <span className="text-subtle-foreground">{projects.join(', ')}</span> : null}
    </Link>
  );
}
