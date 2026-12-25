'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BookmarkPlus, Check, Ellipsis, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button, Input, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';

/** Keeps the whole list of views (the API replaces it as sent) and returns what it saved, or null with the reason shown. */
async function saveViews(list) {
  try {
    return (await apiFetch('/preferences', { method: 'PATCH', body: { saved_views: list } })).saved_views;
  } catch (error) {
    toast.error(error.message);
    return null;
  }
}

const tidy = (name) => name.trim().replace(/\s+/g, ' ');

/** Asks for a view's name. `onSubmit` returns whether it was kept, which closes the dialog. */
function NameDialog({ open, onOpenChange, title, description, initial = '', onSubmit }) {
  const [name, setName] = useState(initial);
  const [saving, setSaving] = useState(false);
  const text = tidy(name);

  async function submit(event) {
    event.preventDefault();
    if (!text || saving) return;
    setSaving(true);
    const kept = await onSubmit(text);
    setSaving(false);
    if (kept) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className={description ? undefined : 'sr-only'}>{description ?? title}</DialogDescription>
        <form onSubmit={submit} className="grid gap-4">
          <Input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} placeholder="Overdue for Dana" autoFocus />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!text || saving}><Check aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Keeps the filters showing now as a view and opens its page. Saving under a name already used replaces that view. */
export function SaveViewButton({ views, filters }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  async function save(name) {
    const same = views.find((view) => view.name.toLowerCase() === name.toLowerCase());
    const saved = await saveViews(same ? views.map((view) => (view === same ? { ...view, name, filters } : view)) : [...views, { name, filters }]);
    if (!saved) return false;
    toast.success(same ? `Updated ${name}` : `Saved ${name}`);
    router.push(`/tasks/views/${saved.find((view) => view.name === name)?.id ?? ''}`);
    router.refresh();
    return true;
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}><BookmarkPlus aria-hidden="true" /> Save view</Button>
      {open ? <NameDialog open onOpenChange={setOpen} title="Save view" description="An existing name is replaced." onSubmit={save} /> : null}
    </>
  );
}

/** A view's page: rename or delete it. */
export function ViewMenu({ views, view }) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);

  async function rename(name) {
    if (!(await saveViews(views.map((item) => (item.id === view.id ? { ...item, name } : item))))) return false;
    router.refresh();
    return true;
  }

  async function remove() {
    if (!(await saveViews(views.filter((item) => item.id !== view.id)))) return;
    toast.success(`Deleted ${view.name}`);
    router.push('/tasks');
    router.refresh();
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" aria-label="View actions"><Ellipsis aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroups groups={[
            [<DropdownMenuItem key="rename" onSelect={() => setRenaming(true)}><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>],
            [<DropdownMenuItem key="delete" onSelect={remove}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>]
          ]} />
        </DropdownMenuContent>
      </DropdownMenu>
      {renaming ? <NameDialog open onOpenChange={setRenaming} title="Rename view" initial={view.name} onSubmit={rename} /> : null}
    </>
  );
}
