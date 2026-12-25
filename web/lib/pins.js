'use client';

/** Pinning a project to the sidebar (`pinned_projects` in /preferences, shared with the Apple apps). */
import { toast } from 'sonner';
import { apiFetch } from './client-api.js';

export async function setPinned(projectId, on, refresh) {
  try {
    const { pinned_projects: list = [] } = await apiFetch('/preferences');
    const others = list.filter((id) => id !== projectId);
    await apiFetch('/preferences', { method: 'PATCH', body: { pinned_projects: on ? [...others, projectId] : others } });
    refresh();
  } catch (error) {
    toast.error(`Could not ${on ? 'pin' : 'unpin'} the project`, { description: error.message });
  }
}
