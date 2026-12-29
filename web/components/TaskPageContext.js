'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/client-api.js';
import { pullRequestsOf } from '../lib/pullrequest.js';

const TaskPageContext = createContext(null);

/** What the parts of a task's page share (the header's buttons, the review card and the composer), or null off it. */
export const useTaskPage = () => useContext(TaskPageContext);

/** The newest of the task's agent threads that can still be written to. */
export const messageThread = (task) => (task.thread_states || []).filter((thread) => thread.thread_id && thread.status !== 'settled').sort((left, right) => right.id - left.id)[0] ?? null;

/**
 * Reads the task's open pull request once (whether it can be merged, its preview) for the header and the review card, and holds the
 * composer's mode, so "Ask for a change" can turn it to AI and put the cursor in it.
 */
export function TaskPageProvider({ task, children }) {
  const pull = pullRequestsOf(task).find((item) => item.state === 'open') ?? null;
  const url = pull?.url ?? null;
  const [details, setDetails] = useState(null);
  const [mode, setMode] = useState('comment');
  const composer = useRef(null);

  const load = useCallback(() => {
    if (!url) return Promise.resolve();
    return apiFetch(`/tasks/${task.id}/pull-request?url=${encodeURIComponent(url)}`).then(setDetails).catch(() => setDetails(null));
  }, [task.id, url]);
  useEffect(() => { load(); }, [load, task.updated_at]);

  const askForChange = () => {
    setMode('ai');
    requestAnimationFrame(() => {
      composer.current?.scrollIntoView({ block: 'center' });
      composer.current?.focus({ preventScroll: true });
    });
  };
  // Open until the details say otherwise: a merge made just now shows before the task's next sync does.
  const reviewing = Boolean(pull) && (!details || details.state === 'open');
  return <TaskPageContext.Provider value={{ pull, details: url ? details : null, reviewing, reload: load, mode, setMode, composer, askForChange, thread: messageThread(task) }}>{children}</TaskPageContext.Provider>;
}
