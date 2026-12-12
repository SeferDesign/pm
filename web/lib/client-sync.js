'use client';

import { toast } from 'sonner';
import { apiFetch } from './client-api.js';
import { sourceLabels } from './format.js';

/** Refreshes every source (or one), says how it went in a toast, and returns whether it ran at all. The caller reloads the page's data. */
export async function syncSources({ source } = {}) {
  try {
    const results = await apiFetch('/sync', { method: 'POST', body: source ? { source } : {} });
    const failed = Object.entries(results).filter(([, result]) => !result.ok);
    const total = Object.values(results).reduce((sum, result) => sum + (result.count || 0), 0);
    if (failed.length) {
      toast.warning(`Synced ${total} tasks, with problems`, { description: failed.map(([name, result]) => `${sourceLabels[name]}: ${result.message}`).join('\n') });
    } else {
      toast.success(`Synced ${total} tasks`);
    }
    return true;
  } catch (error) {
    toast.error('Sync failed', { description: error.message });
    return false;
  }
}
