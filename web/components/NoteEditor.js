'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { CircleHelp, ListChecks, ListPlus, MoreHorizontal, Pencil, Ruler, SpellCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { checkCounts, checkLabel, taskItems, toggleCheckbox, withTaskLinks } from '../lib/checklist.js';
import { clearDraft, loadDraft, retryDelay, storeDraft } from '../lib/note-drafts.js';
import { cn } from '../lib/utils.js';
import MarkdownPreview from './MarkdownPreview.js';
import MarkdownEditor from './LazyMarkdownEditor.js';
import { PreviewToggle } from './MarkdownField.js';
import NoteConflict from './NoteConflict.js';
import NoteRenameDialog from './NoteRenameDialog.js';
import NoteTasksDialog from './NoteTasksDialog.js';
import NoteTiePicker, { tieBody } from './NoteTiePicker.js';
import { NoteSyncBadge } from './NoteSyncBadge.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger, Button } from '@seferdesign/ui';

const saveDelay = 800;
const spellKey = 'pm-notes-spellcheck';
// Where a note's page goes back to: its project's or client's notes, or all of them.
const backHref = (note) => (note.project ? `/projects/${note.project.id}?tab=notes` : note.client ? `/clients/${note.client.slug}?tab=notes` : '/notes');

/**
 * Writes a note: Markdown source with a preview, saved as you type. Each save names the version it started from, so if
 * the note changed elsewhere meanwhile (your Mac, another window) nothing is overwritten: you choose which to keep.
 * Highlight text and "Make tasks" asks AI to turn it into tasks you review before they are created. What is typed is also kept in this
 * browser until pm has it, and a save that fails is tried again, so a dropped connection loses nothing.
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
  const [renaming, setRenaming] = useState(false);
  const [caret, setCaret] = useState({ from: 0, to: 0 });
  const [taskLines, setTaskLines] = useState(null);
  const [spell, setSpell] = useState(true);
  const controls = useRef(null);
  const quiet = useRef(false);
  const shownText = useDeferredValue(text);
  const checks = checkCounts(shownText);
  // The unticked checklist items at the caret (or in the selection) that can become tasks.
  const liftable = taskItems(text, caret.from, caret.to);
  const version = useRef(initial.version);
  const latest = useRef(initial.content);
  const savedText = useRef(initial.content);
  const failures = useRef(0);
  const draftTimer = useRef(null);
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
      savedText.current = content;
      failures.current = 0;
      setNote(saved);
      setStatus(latest.current === content ? 'saved' : 'unsaved');
      // What is still in the browser is what was typed since.
      if (latest.current === content) clearDraft(initial.id); else storeDraft(initial.id, latest.current, version.current);
    } catch (failure) {
      if (failure.status === 409 && failure.data?.note) {
        conflicted.current = true;
        setTheirs(failure.data.note);
        setStatus('conflict');
      } else {
        failures.current += 1;
        setStatus('failed');
        // Said once; the tries that follow are quiet.
        if (failures.current === 1) toast.error(`Not saved: ${failure.message}. Retrying; your text is kept in this browser.`);
      }
    } finally {
      saving.current = false;
      if (again.current) { again.current = false; save(); }
    }
  }, [initial.id]);

  // Saves now, and says whether the note is saved: for what reads the note from pm (AI, a workflow), which would otherwise see it a moment behind.
  const settle = useCallback(async () => {
    clearTimeout(timer.current);
    for (let waited = 0; saving.current && waited < 200; waited += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
    if (latest.current !== savedText.current && !conflicted.current) await save();
    if (latest.current === savedText.current) return true;
    toast.error(conflicted.current ? 'This note changed somewhere else: choose which version to keep first' : 'The note could not be saved yet');
    return false;
  }, [save]);

  function changed(next) {
    latest.current = next;
    setText(next);
    setStatus('unsaved');
    clearTimeout(timer.current);
    timer.current = setTimeout(save, saveDelay);
    clearTimeout(draftTimer.current);
    // Not once the text is saved (a quick ⌘S, or ⌘↩ that closes the editor, saves before this fires): a draft left behind would later offer to overwrite a newer note.
    draftTimer.current = setTimeout(() => { if (latest.current !== savedText.current) storeDraft(initial.id, latest.current, version.current); }, 300);
  }

  // Text typed here that never reached pm (it was unreachable, or the tab closed first) comes back, on the version it was typed on, so a
  // note that changed elsewhere since shows as a conflict rather than being overwritten.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const draft = loadDraft(initial.id);
    if (!draft) return;
    if (draft.text === initial.content) { clearDraft(initial.id); return; }
    version.current = draft.baseVersion;
    latest.current = draft.text;
    setText(draft.text);
    setEditorKey((key) => key + 1);
    setStatus('unsaved');
    timer.current = setTimeout(save, 0);
    toast('Restored the changes you had not saved');
  }, [initial.id, initial.content, save]);

  // A save that failed is tried again, 5 s, 10 s, 20 s… apart, until it works or the note changes elsewhere.
  useEffect(() => {
    if (status !== 'failed') return undefined;
    const wait = setTimeout(save, retryDelay(failures.current - 1) * 1000);
    return () => clearTimeout(wait);
  }, [status, save]);

  // Spellcheck is the browser's; whether it is on is remembered here.
  useEffect(() => { setSpell(window.localStorage.getItem(spellKey) !== 'off'); }, []);
  function toggleSpell() {
    const next = !spell;
    setSpell(next);
    window.localStorage.setItem(spellKey, next ? 'on' : 'off');
  }

  // Text the page changes itself (a box ticked in the preview, the other version chosen, tasks linked) goes into the editor as an edit, so ⌘Z
  // still undoes it and what was written before is not lost to the undo history. `quiet`: that edit is not a change to save (it is saved already).
  function edit(next, { save: saveIt = true } = {}) {
    if (!controls.current) { latest.current = next; setText(next); setEditorKey((key) => key + 1); if (saveIt) changed(next); return; }
    quiet.current = !saveIt;
    controls.current.replaceText(next);
    quiet.current = false;
  }
  function typed(next) {
    if (!quiet.current) { changed(next); return; }
    latest.current = next;
    setText(next);
  }

  // Ticking a box in the preview edits the text, which saves like any other edit.
  function tick(line) {
    const next = toggleCheckbox(latest.current, line);
    if (next !== latest.current) edit(next);
  }

  // Checklist items made into tasks link to them.
  function linkTasks(made) {
    edit(withTaskLinks(latest.current, made, window.location.origin));
  }

  // ⌘↩: saved, then back to the notes.
  async function saveAndClose() {
    if (await settle()) router.push(backHref(note));
  }

  // A saved version reaches the file on your Mac at pm agent's next sync (a few seconds): watch for it.
  useEffect(() => {
    if (note.mac_sync !== 'waiting') return undefined;
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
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
    const warn = (event) => { if (status === 'unsaved' || status === 'saving' || status === 'conflict' || status === 'failed') event.preventDefault(); };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('beforeunload', warn);
    return () => { document.removeEventListener('visibilitychange', flush); window.removeEventListener('beforeunload', warn); };
  }, [status, save]);

  function useTheirs() {
    version.current = theirs.version;
    savedText.current = theirs.content;
    conflicted.current = false;
    clearTimeout(timer.current);
    clearDraft(initial.id);
    edit(theirs.content, { save: false });
    latest.current = theirs.content;
    setText(theirs.content);
    setNote(theirs);
    setTheirs(null);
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
      const sent = latest.current;
      const saved = await apiFetch(`/notes/pm/${initial.id}`, { method: 'PUT', body: { ...tieBody(value), content: sent, base_version: version.current } });
      version.current = saved.version;
      savedText.current = sent;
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

  // A new file name (the title is the text's first heading). The text you have goes with it, like a new tie.
  async function rename(name) {
    if (saving.current || conflicted.current) { toast('Wait for the note to save first'); return false; }
    clearTimeout(timer.current);
    saving.current = true;
    setStatus('saving');
    try {
      const sent = latest.current;
      const saved = await apiFetch(`/notes/pm/${initial.id}`, { method: 'PUT', body: { name, content: sent, base_version: version.current } });
      version.current = saved.version;
      savedText.current = sent;
      setNote(saved);
      setStatus('saved');
      router.refresh();
      return true;
    } catch (failure) {
      if (failure.status === 409 && failure.data?.note) {
        conflicted.current = true;
        setTheirs(failure.data.note);
        setStatus('conflict');
      } else {
        setStatus('unsaved');
        toast.error(failure.message);
      }
      return false;
    } finally {
      saving.current = false;
    }
  }

  async function remove() {
    if (!window.confirm(`Delete “${note.title}”? Its Mac file goes too. Restore it from Recently deleted within 30 days.`)) return;
    try {
      await apiFetch(`/notes/pm/${initial.id}?base_version=${version.current}`, { method: 'DELETE' });
      clearDraft(initial.id);
      toast.success('Note deleted', { description: 'Restore it from Recently deleted within 30 days.' });
      router.push(backHref(note));
    } catch (failure) {
      toast.error(failure.message);
    }
  }

  const statusText = { saved: 'Saved', unsaved: 'Editing…', saving: 'Saving…', failed: 'Not saved, trying again', conflict: 'Changed elsewhere' }[status];

  return (
    <div className="grid w-full max-w-3xl content-start gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <PreviewToggle preview={mode === 'preview'} onChange={(on) => setMode(on ? 'preview' : 'write')} what="the note" />
        <Button asChild size="sm" variant={note.follow_up === 'pending' ? 'default' : 'outline'} title="Go through this meeting's action items and draft a recap">
          <Link href={`/workflows/meeting/${note.id}/follow-up`} onClick={async (event) => { event.preventDefault(); if (await settle()) router.push(`/workflows/meeting/${note.id}/follow-up`); }}><ListChecks aria-hidden="true" /> Follow up</Link>
        </Button>
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="form-label whitespace-nowrap">Tied to</span>
          <NoteTiePicker note={note} onChange={retie} disabled={status === 'conflict'} />
        </div>
        <span className="ml-auto"><NoteSyncBadge note={note} /></span>
        {checks ? <span className="text-xs text-muted-foreground tabular-nums" title="Checklist items ticked"><ListChecks className="mr-1 inline size-3.5" aria-hidden="true" />{checkLabel(checks)}</span> : null}
        {/* Saved is the usual state and is not said. */}
        <span className={cn('text-xs', status === 'failed' || status === 'conflict' ? 'text-danger' : 'text-muted-foreground')} aria-live="polite">{status === 'saved' ? '' : statusText}</span>
        <span className="inline-flex size-8 items-center justify-center text-muted-foreground" title="/ for blocks, @ to link a client, project, task or note, click a box to tick it, ⌘S saves, ⌘↩ saves and closes, ⌘F finds" role="img" aria-label="Editor shortcuts: / for blocks, @ to link, ⌘S saves, ⌘↩ saves and closes, ⌘F finds">
          <CircleHelp className="size-4" aria-hidden="true" />
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" size="icon" variant="ghost" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroups groups={[
              [
                <DropdownMenuItem key="ai" disabled={!(selection.trim() || text.trim()) || mode !== 'write'} onSelect={async () => { if (await settle()) setAsking(selection); }}>
                  <ListPlus aria-hidden="true" /> Make tasks with AI
                </DropdownMenuItem>,
                <DropdownMenuItem key="lines" disabled={!liftable.length || mode !== 'write'} onSelect={() => setTaskLines(liftable)}>
                  <ListChecks aria-hidden="true" /> {liftable.length > 1 ? `Make ${liftable.length} tasks` : 'Make a task'}
                </DropdownMenuItem>,
                <DropdownMenuItem key="scope" onSelect={async () => { if (await settle()) router.push(`/workflows/scope?note=${note.id}`); }}><Ruler aria-hidden="true" /> Scope a project</DropdownMenuItem>
              ],
              [
                <DropdownMenuItem key="spell" onSelect={toggleSpell}><SpellCheck aria-hidden="true" /> {spell ? 'Turn spellcheck off' : 'Turn spellcheck on'}</DropdownMenuItem>,
                <DropdownMenuItem key="rename" onSelect={() => setRenaming(true)}><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>
              ],
              [<DropdownMenuItem key="delete" variant="destructive" onSelect={remove}><Trash2 aria-hidden="true" /> Delete note</DropdownMenuItem>]
            ]} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {note.conflict_copy ? <NoteConflict note={note} original={initial.conflict_of ?? null} text={text} disabled={status !== 'saved'} /> : null}

      {theirs ? (
        <div className="grid gap-2 rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm" role="alert">
          <p><strong>This note changed somewhere else</strong> (on your Mac, or in another window) while you were writing. Your text is unsaved.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={keepMine}>Keep mine</Button>
            <Button type="button" size="sm" variant="outline" onClick={useTheirs}>Use the other version</Button>
          </div>
        </div>
      ) : null}

      <div className={cn('rounded-lg border border-border bg-card px-4 sm:px-6', mode === 'write' ? '' : 'hidden')}>
        <MarkdownEditor key={editorKey} value={text} onChange={typed} onSelection={setSelection} onCaret={(from, to) => setCaret({ from, to })} onSave={settle} onSaveClose={saveAndClose}
          controls={controls} menus find autoFocus spellcheck={spell} ariaLabel={note.title} />
      </div>
      {mode === 'preview' ? (
        <div className="rounded-lg border border-border bg-card px-4 py-4 sm:px-6">
          <MarkdownPreview value={text} onToggleCheckbox={tick} />
        </div>
      ) : null}
      <NoteTasksDialog note={note} selection={asking} lines={taskLines} onClose={() => { setAsking(null); setTaskLines(null); }} onCreated={linkTasks} />
      <NoteRenameDialog note={note} open={renaming} onOpenChange={setRenaming} onRename={rename} />
    </div>
  );
}
