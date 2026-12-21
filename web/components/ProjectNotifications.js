'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { toggleSkip } from '../lib/notifications.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@seferdesign/ui';

/**
 * Which kinds of notification you skip for this project. It is the same choice as Settings → Notifications → Skip for a project: yours
 * alone (a project is shared, your notifications are not), saved as you tick.
 */
export default function ProjectNotifications({ project, initial }) {
  const [skipped, setSkipped] = useState(initial.project_skips?.[project.id] || []);
  const [saving, setSaving] = useState(false);
  const types = initial.project_event_types || [];

  async function change(key, on) {
    const before = skipped;
    const next = toggleSkip(skipped, key, on);
    setSkipped(next);
    setSaving(true);
    try {
      const saved = await apiFetch('/notifications/settings', { method: 'PATCH', body: { project_skips: { [project.id]: next } } });
      setSkipped(saved.project_skips?.[project.id] || []);
    } catch (error) {
      setSkipped(before);
      toast.error('Could not save', { description: error.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mb-6 w-full max-w-3xl">
      <CardHeader>
        <CardTitle>Your notifications</CardTitle>
        <CardDescription>Skip some kinds of notification for {project.name} and keep hearing about everything else. This is your choice alone; other people on this pm keep theirs. All your choices are in Settings → Notifications.</CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1" role="group" aria-label={`Skip for ${project.name}`}>
        {types.map((type) => (
          <label key={type.key} className="flex items-start gap-3 py-1.5">
            <input type="checkbox" className="mt-1 size-4 shrink-0" checked={skipped.includes(type.key)} onChange={(event) => change(type.key, event.target.checked)} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Skip {type.label.toLowerCase()}</span>
              <span className="block text-sm text-muted-foreground">{type.description}</span>
            </span>
          </label>
        ))}
        {saving ? <span className="text-sm text-muted-foreground">Saving…</span> : null}
      </CardContent>
    </Card>
  );
}
