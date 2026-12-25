'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarRange, CircleCheck, CircleDot, CirclePause, Pencil, Pin, PinOff, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button, ContextMenu, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenuItem, Input } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { setPinned } from '../lib/pins.js';
import BrandIcon from './BrandIcon.js';
import NewTaskDialog from './NewTaskDialog.js';

/**
 * What a project's menus share: pausing, resuming and finishing it, its target date and its pin. `statusItems` are those, and
 * `dialogs` must be drawn once beside the menu.
 */
export function useProjectActions(project, { pinned = false } = {}) {
  const router = useRouter();
  const [dating, setDating] = useState(false);
  const [date, setDate] = useState('');
  const patch = async (body, said, back) => {
    try {
      await apiFetch(`/projects/${project.id}`, { method: 'PATCH', body });
      toast.success(said, back ? { action: { label: 'Undo', onClick: () => patch(back, 'Put back') } } : undefined);
      router.refresh();
    } catch (error) {
      toast.error('Could not change the project', { description: error.message });
    }
  };
  const status = (next, said) => patch({ status: next }, said, { status: project.status });
  const statusItems = [
    project.status === 'active'
      ? <DropdownMenuItem key="pause" onSelect={() => status('paused', `Paused ${project.name}`)}><CirclePause aria-hidden="true" /> Pause</DropdownMenuItem>
      : <DropdownMenuItem key="resume" onSelect={() => status('active', `Resumed ${project.name}`)}><CircleDot aria-hidden="true" /> Resume</DropdownMenuItem>,
    project.status === 'done' ? null : <DropdownMenuItem key="done" onSelect={() => status('done', `Marked ${project.name} done`)}><CircleCheck aria-hidden="true" /> Mark done</DropdownMenuItem>
  ];
  const dateItem = <DropdownMenuItem key="date" onSelect={() => { setDate(project.own_target_date || project.target_date || ''); setDating(true); }}><CalendarRange aria-hidden="true" /> Set target date…</DropdownMenuItem>;
  const pinItem = (
    <DropdownMenuItem key="pin" onSelect={() => setPinned(project.id, !pinned, () => router.refresh())}>
      {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />} {pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
    </DropdownMenuItem>
  );
  const dialogs = dating ? (
    <Dialog open onOpenChange={setDating}>
      <DialogContent className="sm:max-w-sm">
        <DialogTitle>Target date</DialogTitle>
        <DialogDescription className="sr-only">Choose the day the project is due</DialogDescription>
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); setDating(false); patch({ target_date: date || null }, date ? 'Set the target date' : 'Cleared the target date'); }}>
          <Input type="date" aria-label="Target date" value={date} onChange={(event) => setDate(event.target.value)} autoFocus />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDating(false)}>Cancel</Button>
            <Button type="submit"><CalendarRange aria-hidden="true" /> Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  ) : null;
  return { statusItems, dateItem, pinItem, dialogs };
}

/** A project's card in the list, with its right-click menu. ↑ and ↓ move to it and Return opens it. `shortcuts` are its quick links. */
export default function ProjectRow({ project, shortcuts = [], pinned = false, children }) {
  const [adding, setAdding] = useState(false);
  const { statusItems, pinItem, dialogs } = useProjectActions(project, { pinned });
  return (
    <>
      <ContextMenu groups={() => [
        [
          <DropdownMenuItem key="task" onSelect={() => setAdding(true)}><Plus aria-hidden="true" /> New task</DropdownMenuItem>,
          ...shortcuts.map((item) => <DropdownMenuItem key={item.href} asChild><a href={item.href} {...(item.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}><BrandIcon source={item.source} /> Open {item.label}</a></DropdownMenuItem>)
        ],
        [<DropdownMenuItem key="edit" asChild><Link href={`/projects/${project.id}?tab=settings`}><Pencil aria-hidden="true" /> Edit</Link></DropdownMenuItem>, pinItem],
        statusItems
      ]}>
        <div data-list-row tabIndex={-1} role="group" aria-label={project.name} className="grid rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{children}</div>
      </ContextMenu>
      {adding ? <NewTaskDialog client={{ slug: project.client_slug }} project={{ id: project.id }} open={adding} onOpenChange={setAdding} /> : null}
      {dialogs}
    </>
  );
}
