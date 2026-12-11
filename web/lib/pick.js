'use client';

import { toast } from 'sonner';
import { apiFetch } from './client-api.js';
import { progressToast } from './progress.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Shows a Finder dialog on your Mac through `pm agent` and returns the chosen path, or null if you cancelled. A browser
 * never gives a page the full path of a folder or file, so the browser's own picker can't fill these fields.
 */
export async function pickPath({ kind, prompt, start, extensions }) {
  let pick;
  try {
    ({ pick } = await apiFetch('/picks', { method: 'POST', body: { kind, prompt, start, extensions } }));
  } catch (error) {
    toast.error(`Could not open the Finder dialog`, { description: error.message });
    return null;
  }
  const id = toast.loading('Choose in the Finder dialog on your Mac…');
  try {
    for (let attempt = 0; attempt < 600; attempt += 1) {
      await wait(500);
      const current = await apiFetch(`/picks/${pick.id}`);
      if (current.status === 'done') {
        toast.dismiss(id);
        return current.path;
      }
      if (current.status === 'failed' || current.status === 'expired') {
        if (current.message === 'Cancelled') toast.dismiss(id);
        else toast.error('The Finder dialog did not work', { id, description: current.message || current.status });
        return null;
      }
    }
    progressToast('Still waiting for the Finder dialog', { id });
  } catch (error) {
    toast.error('The Finder dialog did not work', { id, description: error.message });
  }
  return null;
}
