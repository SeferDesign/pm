'use client';

import { useEffect, useState } from 'react';
import { FolderInput } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { clientColor, plural } from '../lib/format.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';

/**
 * Move a Linear task to another project. The task moves in Linear itself (into the project's Linear project or team), so only
 * the projects that follow one in Linear are offered. `onMove(projectId)` makes the change and returns whether it worked.
 * `count` (a bulk move: `task` is then only a stand-in) says how many tasks move.
 */
export default function MoveDialog({ task, open, onOpenChange, onMove, count = 0 }) {
  const [projects, setProjects] = useState(null);
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    apiFetch('/projects').then((list) => { if (live) setProjects(list); }).catch((failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [open]);

  const options = (projects || [])
    .filter((project) => project.id !== task.project_id && (task.source === 'pm' || project.linear_targets?.length))
    .map((project) => ({
      value: String(project.id),
      label: project.name,
      description: project.client_name,
      icon: <ColorDot color={clientColor({ client_color: project.client_color })} />
    }));

  async function move() {
    setSaving(true);
    const worked = await onMove(Number(chosen));
    setSaving(false);
    if (worked) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{count ? `Move ${plural(count, 'task')} to another project` : 'Move to another project'}</DialogTitle>
        <DialogDescription>
          {task.source === 'pm' ? `${count ? plural(count, 'task') : task.external_id} ${count > 1 ? 'move' : 'moves'} to the project you choose, and keep ${count > 1 ? 'their identifiers' : 'its identifier'}.`
            : `${count ? `${plural(count, 'task')} ${count === 1 ? 'moves' : 'move'} in Linear itself` : `${task.external_id} moves in Linear too`}, into the project's Linear project or team. Only projects that follow Linear are listed.`}
        </DialogDescription>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <RichSelect aria-label="Project" value={chosen} onValueChange={setChosen} options={options}
          placeholder={projects ? (options.length ? 'Choose a project' : task.source === 'pm' ? 'No other project' : 'No other project follows Linear') : 'Loading…'} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={!chosen || saving} onClick={move}><FolderInput aria-hidden="true" /> {saving ? 'Moving…' : count ? `Move ${plural(count, 'task')}` : 'Move'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
