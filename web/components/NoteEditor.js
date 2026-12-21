'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ListChecks, ListPlus, Pencil, Ruler, Sparkles, SpellCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { checkCounts, checkLabel, taskItems, toggleCheckbox, withTaskLinks } from '../lib/checklist.js';
import { wordCount } from '../lib/markdown-format.js';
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
import { Button } from '@seferdesign/ui';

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
  const words = wordCount(shownText);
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
        if (failures.current === 1) toast.error(`Not saved: ${failure.message}. pm keeps trying, and the text is kept in this browser.`);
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
    if (!window.confirm(`Delete “${note.title}”? pm agent deletes its file on your Mac too. You can bring it back from Notes → Recently deleted for 30 days.`)) return;
    try {
      await apiFetch(`/notes/pm/${initial.id}?base_version=${version.current}`, { method: 'DELETE' });
      clearDraft(initial.id);
      toast.success('Note deleted', { description: 'It stays under Recently deleted on the Notes page for 30 days.' });
      router.push(backHref(note));
    } catch (failure) {
      toast.error(failure.message);
    }
  }

  const statusText = { saved: 'Saved', unsaved: 'Editing…', saving: 'Saving…', failed: 'Not saved, trying again', conflict: 'Changed elsewhere' }[status];

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <PreviewToggle preview={mode === 'preview'} onChange={(on) => setMode(on ? 'preview' : 'write')} what="the note" />
        <Button type="button" size="sm" variant="outline" disabled={!(selection.trim() || text.trim()) || mode !== 'write'} onClick={async () => { if (await settle()) setAsking(selection); }}
          title={selection.trim() ? 'Ask AI to turn the highlighted text into tasks' : 'Ask AI to turn the whole note into tasks (highlight text to use just that)'}>
          <Sparkles aria-hidden="true" /> Make tasks with AI
        </Button>
        <Button asChild size="sm" variant="outline" title="Have AI propose a project with tasks and milestones from this note">
          <Link href={`/workflows/scope?note=${note.id}`} onClick={async (event) => { event.preventDefault(); if (await settle()) router.push(`/workflows/scope?note=${note.id}`); }}><Ruler aria-hidden="true" /> Scope a project</Link>
        </Button>
        <Button asChild size="sm" variant={note.follow_up === 'pending' ? 'default' : 'outline'} title="Go through this meeting's action items and draft a recap">
          <Link href={`/workflows/meeting/${note.id}/follow-up`} onClick={async (event) => { event.preventDefault(); if (await settle()) router.push(`/workflows/meeting/${note.id}/follow-up`); }}><ListChecks aria-hidden="true" /> Follow up</Link>
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!liftable.length || mode !== 'write'} onClick={() => setTaskLines(liftable)}
          title={liftable.length ? `Make ${liftable.length === 1 ? 'this checklist item a task' : `these ${liftable.length} checklist items tasks`}` : 'Put the caret on an unticked checklist item (- [ ]) to make a task of it'}>
          <ListPlus aria-hidden="true" /> {liftable.length > 1 ? `Make ${liftable.length} tasks` : 'Make a task'}
        </Button>
        <span className="ml-auto"><NoteSyncBadge note={note} /></span>
        {checks ? <span className="text-xs text-muted-foreground tabular-nums" title="Checklist items ticked"><ListChecks className="mr-1 inline size-3.5" aria-hidden="true" />{checkLabel(checks)}</span> : null}
        <span className="text-xs text-muted-foreground tabular-nums">{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
        <span className={cn('text-xs', status === 'failed' || status === 'conflict' ? 'text-danger' : 'text-muted-foreground')} aria-live="polite">{statusText}</span>
        <Button type="button" size="sm" variant="ghost" onClick={toggleSpell} aria-label="Spellcheck" aria-pressed={spell} title={spell ? 'Spellcheck is on' : 'Spellcheck is off'} className={spell ? '' : 'text-muted-foreground'}><SpellCheck aria-hidden="true" /></Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(true)} aria-label="Rename note" title="Rename the note's file"><Pencil aria-hidden="true" /></Button>
        <Button type="button" size="sm" variant="ghost" onClick={remove} aria-label="Delete note"><Trash2 aria-hidden="true" /></Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="form-label">Tied to</span>
        <NoteTiePicker note={note} onChange={retie} disabled={status === 'conflict'} />
      </div>

      {note.conflict_copy ? <NoteConflict note={note} original={initial.conflict_of ?? null} text={text} disabled={status !== 'saved'} /> : null}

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
        <MarkdownEditor key={editorKey} value={text} onChange={typed} onSelection={setSelection} onCaret={(from, to) => setCaret({ from, to })} onSave={settle} onSaveClose={saveAndClose}
          controls={controls} menus find spellcheck={spell} ariaLabel={note.title} />
      </div>
      {mode === 'preview' ? (
        <div className="rounded-lg border border-border bg-card px-4 py-4 sm:px-6">
          <MarkdownPreview value={text} onToggleCheckbox={tick} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Kept in <span className="font-mono">~/.pm/notes/{note.path}</span> on your Mac by pm agent.
      </p>
      <p className="text-xs text-muted-foreground">
        <kbd className="font-mono">/</kbd> for blocks · <kbd className="font-mono">@</kbd> to link a client, project, task or note · click a box to tick it · <kbd className="font-mono">⌘S</kbd> saves · <kbd className="font-mono">⌘↩</kbd> saves and closes · <kbd className="font-mono">⌘F</kbd> finds
      </p>

      <NoteTasksDialog note={note} selection={asking} lines={taskLines} onClose={() => { setAsking(null); setTaskLines(null); }} onCreated={linkTasks} />
      <NoteRenameDialog note={note} open={renaming} onOpenChange={setRenaming} onRename={rename} />
    </div>
  );
}
