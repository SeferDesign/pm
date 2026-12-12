'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, PencilLine, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { toggleCheckbox } from '../lib/checklist.js';
import { cn } from '../lib/utils.js';
import Markdown from './Markdown.js';
import MarkdownEditor from './MarkdownEditor.js';
import NoteTasksDialog from './NoteTasksDialog.js';
import NoteTiePicker, { tieBody } from './NoteTiePicker.js';
import { NoteSyncBadge } from './NoteSyncBadge.js';
import { Button } from './ui/button.js';

const saveDelay = 800;

/**
 * Writes a note: Markdown source with a preview, saved as you type. Each save names the version it started from, so if
 * the note changed elsewhere meanwhile (your Mac, another window) nothing is overwritten: you choose which to keep.
 * Highlight text and "Make tasks" asks AI to turn it into tasks you review before they are created.
 */
export default function NoteEditor({ note: initial }) {
  const router = useRouter();
  const [note, setNote] = useState(initial);
  const [text, setText] = useState(initial.content);
  const [editorKey, setEditorKey] = useState(0);
  const [mode, setMode] = useState('write');
  const [status, setStatus] = useState('saved');
  const [theirs, setTheirs] = useState(null);
  const [selection, setSelection] = useState('');
  const [asking, setAsking] = useState(null);
  const version = useRef(initial.version);
  const latest = useRef(initial.content);
  const saving = useRef(false);
  const again = useRef(false);
  const timer = useRef(null);
  const conflicted = useRef(false);

  const save = useCallback(async () => {
    if (conflicted.current) return;
    if (saving.current) { again.current = true; return; }
    saving.current = true;
    const content = latest.current;
    setStatus('saving');
    try {
      const saved = await apiFetch(`/notes/pm/${initial.id}`, { method: 'PUT', body: { content, base_version: version.current } });
      version.current = saved.version;
      setNote(saved);
      setStatus(latest.current === content ? 'saved' : 'unsaved');
    } catch (failure) {
      if (failure.status === 409 && failure.data?.note) {
        conflicted.current = true;
        setTheirs(failure.data.note);
        setStatus('conflict');
      } else {
        setStatus('failed');
        toast.error(failure.message);
      }
    } finally {
      saving.current = false;
      if (again.current) { again.current = false; save(); }
    }
  }, [initial.id]);

  function changed(next) {
    latest.current = next;
    setText(next);
    setStatus('unsaved');
    clearTimeout(timer.current);
    timer.current = setTimeout(save, saveDelay);
  }

  // Ticking a box in the preview edits the text, which saves like any other edit.
  function tick(line) {
    const next = toggleCheckbox(latest.current, line);
    if (next === latest.current) return;
    changed(next);
    setEditorKey((key) => key + 1);
  }

  // A saved version reaches the file on your Mac at pm agent's next sync (every 15 seconds): watch for it.
  useEffect(() => {
    if (note.mac_sync !== 'waiting') return undefined;
    const timer = setInterval(async () => {
      try {
        const fresh = await apiFetch(`/notes/pm/${initial.id}`);
        setNote((current) => ({ ...current, mac_sync: fresh.mac_sync }));
      } catch { /* try again next time */ }
    }, 5000);
    return () => clearInterval(timer);
  }, [note.mac_sync, initial.id]);

  // Unsaved text: save it when you leave the tab, and warn when you close it before that is done.
  useEffect(() => {
    const flush = () => { if (document.visibilityState === 'hidden' && status === 'unsaved') { clearTimeout(timer.current); save(); } };
    const warn = (event) => { if (status === 'unsaved' || status === 'saving' || status === 'conflict') event.preventDefault(); };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('beforeunload', warn);
    return () => { document.removeEventListener('visibilitychange', flush); window.removeEventListener('beforeunload', warn); };
  }, [status, save]);

  function useTheirs() {
    version.current = theirs.version;
    latest.current = theirs.content;
    conflicted.current = false;
    setText(theirs.content);
    setNote(theirs);
    setTheirs(null);
    setEditorKey((key) => key + 1);
    setStatus('saved');
  }

  function keepMine() {
    version.current = theirs.version;
    conflicted.current = false;
    setTheirs(null);
    save();
  }

  // A new tie moves the note's file; the text you have goes with it, so nothing waits on the autosave.
  async function retie(value) {
    if (saving.current || conflicted.current) { toast('Wait for the note to save first'); return; }
    clearTimeout(timer.current);
    saving.current = true;
    setStatus('saving');
    try {
      const saved = await apiFetch(`/notes/pm/${initial.id}`, { method: 'PUT', body: { ...tieBody(value), content: latest.current, base_version: version.current } });
      version.current = saved.version;
      setNote(saved);
      setStatus('saved');
      router.refresh();
    } catch (failure) {
      if (failure.status === 409 && failure.data?.note) {
        conflicted.current = true;
        setTheirs(failure.data.note);
        setStatus('conflict');
      } else {
        setStatus('failed');
        toast.error(failure.message);
      }
    } finally {
      saving.current = false;
    }
  }

  async function remove() {
    if (!window.confirm(`Delete “${note.title}”? pm agent deletes its file on your Mac too.`)) return;
    try {
      await apiFetch(`/notes/pm/${initial.id}?base_version=${version.current}`, { method: 'DELETE' });
      toast.success('Note deleted');
      router.push(note.project ? `/projects/${note.project.id}?tab=notes` : note.client ? `/clients/${note.client.slug}?tab=notes` : '/notes');
    } catch (failure) {
      toast.error(failure.message);
    }
  }

  const statusText = { saved: 'Saved', unsaved: 'Editing…', saving: 'Saving…', failed: 'Not saved', conflict: 'Changed elsewhere' }[status];

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border p-0.5" role="tablist" aria-label="View">
          {[['write', 'Write', PencilLine], ['preview', 'Preview', Eye]].map(([value, label, Icon]) => (
            <button key={value} type="button" role="tab" aria-selected={mode === value} onClick={() => setMode(value)}
              className={cn('inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-sm', mode === value ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <Icon className="size-3.5" aria-hidden="true" />{label}
            </button>
          ))}
        </div>
        <Button type="button" size="sm" variant="outline" disabled={!(selection.trim() || text.trim()) || mode !== 'write'} onClick={() => setAsking(selection)}
          title={selection.trim() ? 'Ask AI to turn the highlighted text into tasks' : 'Ask AI to turn the whole note into tasks (highlight text to use just that)'}>
          <Sparkles aria-hidden="true" /> Make tasks with AI
        </Button>
        <span className="ml-auto"><NoteSyncBadge note={note} /></span>
        <span className={cn('text-xs', status === 'failed' || status === 'conflict' ? 'text-danger' : 'text-muted-foreground')} aria-live="polite">{statusText}</span>
        <Button type="button" size="sm" variant="ghost" onClick={remove} aria-label="Delete note"><Trash2 aria-hidden="true" /></Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="form-label">Tied to</span>
        <NoteTiePicker note={note} onChange={retie} disabled={status === 'conflict'} />
      </div>

      {note.conflict_copy ? (
        <div className="rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm" role="note">
          <strong>This is a conflict copy.</strong> This note changed on your Mac and in pm at the same time, so pm kept its version and your Mac&apos;s text is here, as its own note. Move what you want into the original, then delete this one.
        </div>
      ) : null}

      {theirs ? (
        <div className="grid gap-2 rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm" role="alert">
          <p><strong>This note changed somewhere else</strong> (on your Mac, or in another window) while you were writing. Your text is still here, unsaved.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={keepMine}>Keep mine</Button>
            <Button type="button" size="sm" variant="outline" onClick={useTheirs}>Use the other version</Button>
          </div>
        </div>
      ) : null}

      <div className={cn('rounded-lg border border-border bg-card px-4 sm:px-6', mode === 'write' ? '' : 'hidden')}>
        <MarkdownEditor key={editorKey} value={text} onChange={changed} onSelection={setSelection} ariaLabel={note.title} />
      </div>
      {mode === 'preview' ? (
        <div className="rounded-lg border border-border bg-card px-4 py-4 sm:px-6">
          {text.trim() ? <Markdown onToggleCheckbox={tick} taskChips>{text}</Markdown> : <p className="text-sm text-muted-foreground">Nothing written yet.</p>}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Kept in <span className="font-mono">~/.pm/notes/{note.path}</span> on your Mac by pm agent.
      </p>

      <NoteTasksDialog note={note} selection={asking} onClose={() => setAsking(null)} />
    </div>
  );
}
