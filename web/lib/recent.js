'use client';

/** The tasks opened lately in this browser, newest first, for the palette's Recent group. */
const key = 'pm.recentTasks';

export function recentTasks() {
  try { return JSON.parse(window.localStorage.getItem(key)) || []; } catch { return []; }
}

export function sawTask(task) {
  const { id, title, client_name, project_name, project_repos, state, source, url, focus, thread_status } = task;
  const kept = { id, title, client_name, project_name, project_repos, state, source, url, focus, thread_status };
  try {
    window.localStorage.setItem(key, JSON.stringify([kept, ...recentTasks().filter((item) => item.id !== id)].slice(0, 5)));
  } catch { /* remembering is a convenience */ }
}
