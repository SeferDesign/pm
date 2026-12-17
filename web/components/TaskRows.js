'use client';

import { TaskRow } from './TaskList.js';
import { useLeaving } from './useLeaving.js';

/**
 * The rows of a list of tasks, each a `TaskRow`; one the person just acted on (done, snoozed, moved…) that the page no longer lists folds away
 * instead of vanishing. `extra(task)` adds props to a row (a checkbox, a note), and `children` is shown after the rows.
 */
export default function TaskRows({ tasks, links, className = 'task-list', extra = null, children = null, ...rowProps }) {
  const shown = useLeaving(tasks);
  return (
    <ul className={className}>
      {shown.map(({ item: task, leaving }) => (
        <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} leaving={leaving} {...rowProps} {...(extra ? extra(task) : null)} />
      ))}
      {children}
    </ul>
  );
}
