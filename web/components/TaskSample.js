'use client';

import { addDays } from '../lib/schedule.js';
import { today } from '../lib/format.js';
import { TaskRow } from './TaskList.js';

/**
 * A made-up task drawn by the real task row, for Settings → Appearance → Tasks: it shows what a task looks like with the
 * choices made there (the provider around it holds them). Nothing in it can be clicked, and nothing is saved.
 */
export default function TaskSample() {
  const day = today();
  const task = {
    id: 0, title: 'Update the pricing page', source: 'linear', kind: 'task', state: 'active', focus: false,
    // eslint-disable-next-line brand/no-color-literals -- a made-up client's color (data)
    client_slug: 'example', client_name: 'Example Co', client_color: '#419f95', project_id: 1, project_name: 'Website',
    assigned_at: `${day}T09:00:00Z`, assigned_by: 'Dana',
    source_created_at: addDays(day, -5), due_date: addDays(day, 3), planned_for: day,
    thread_status: 'working', pr_count: 1, pr_status: { checks: 'passing', review: 'approved' }
  };
  return (
    <ul className="task-list" inert aria-hidden="true">
      <TaskRow task={task} compact assigned />
    </ul>
  );
}
