'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bookmark, BookmarkPlus, Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { cn } from '@/lib/utils';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/** Keeps the whole list of views (the API replaces it as sent) and returns what it saved, or null with the reason shown. */
async function saveViews(list) {
  try {
    return (await apiFetch('/preferences', { method: 'PATCH', body: { saved_views: list } })).saved_views;
  } catch (error) {
    toast.error(error.message);
    return null;
  }
}

/**
 * The Tasks page's saved views: what you saved (a name for a set of filters and a sort, kept for you at the server), each a link that
 * opens the page that way, and "Save view" for the filters showing now. Saving under a name you already have replaces that view.
 */
export default function SavedViews({ views, activeId, filters }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const canSave = Object.keys(filters).length > 0;
  const text = name.trim().replace(/\s+/g, ' ');

  async function save(event) {
    event.preventDefault();
    if (!text || saving) return;
    setSaving(true);
    const same = views.find((view) => view.name.toLowerCase() === text.toLowerCase());
    const saved = await saveViews(same ? views.map((view) => (view === same ? { ...view, name: text, filters } : view)) : [...views, { name: text, filters }]);
    setSaving(false);
    if (!saved) return;
    setOpen(false);
    setName('');
    toast.success(same ? `Updated ${text}` : `Saved ${text}`);
    router.push(`/tasks?view=${saved.find((view) => view.name === text)?.id ?? ''}`);
    router.refresh();
  }

  async function remove(view) {
    const saved = await saveViews(views.filter((item) => item.id !== view.id));
    if (!saved) return;
    toast.success(`Deleted ${view.name}`);
    if (view.id === activeId) router.push('/tasks');
    router.refresh();
  }

  if (!views.length && !canSave) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Saved views" role="group">
      {views.map((view) => (
        <span key={view.id} className={cn('inline-flex items-center rounded-full border text-sm', view.id === activeId ? 'border-primary bg-accent' : 'border-border')}>
          <Link href={`/tasks?view=${view.id}`} className="inline-flex items-center gap-1.5 rounded-l-full py-1 pl-2.5 pr-1.5 hover:underline" aria-current={view.id === activeId ? 'page' : undefined}>
            <Bookmark className="size-3.5 text-muted-foreground" aria-hidden="true" /> {view.name}
          </Link>
          <button type="button" onClick={() => remove(view)} aria-label={`Delete the view ${view.name}`} className="rounded-r-full py-1 pl-0.5 pr-2 text-muted-foreground hover:text-foreground">
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </span>
      ))}
      {canSave ? <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}><BookmarkPlus aria-hidden="true" /> Save view</Button> : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Save view</DialogTitle>
          <DialogDescription>Keeps these filters and this sort under a name, in the Tasks page, ⌘K and the Apple apps. A name you already use is replaced.</DialogDescription>
          <form onSubmit={save} className="grid gap-4">
            <Input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} placeholder="Overdue for Dana" autoFocus />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!text || saving}><Check aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
