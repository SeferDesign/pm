import { callSummaryRequest, cleanPmNotePath, conflictOriginalPath, contentHash, fileNameFor, freePath, isConflictCopy, macSync, meetingNote, noteLimits, noteOutline, noteTasksLimit, noteTasksRequest, pathFor, placeNote, presentNote, readCallSummary, readNoteTasks, readSpeakerNames, readSyncReport, speakerLabels, speakerNamesRequest, taskKey, transcriptLimit } from '../pm-notes.js';
import { loadPlanning } from '../planning/settings.js';
import { createDraft } from '../workflows/drafts.js';
import { followUpTasksRequest, meetingAttendees, meetingDate, recapRequest } from '../workflows/follow-up.js';
import { HttpError, fail, text } from './inputs.js';

export function notesRoutes({ agentStatus, findClient, findProject, findTask, store, v1 }) {
  // --------------------------------------------------------------------------------------------------------- pm notes
  //
  // Notes written in pm (pm-notes.js). `pm agent` mirrors them into `~/.pm/notes/` on your Mac and sends back
  // what you change there. Saves carry the version they started from; an older one is refused with the current note.

  // What `pm agent` last said about syncing `~/.pm/notes/`: when, how it went, and which version of each note the files have.
  const readNotesSync = async () => {
    try { return JSON.parse(await store.getSetting('notes_sync') || 'null'); } catch { return null; }
  };
  const noteContext = async (notes = []) => {
    const taskIds = [...new Set(notes.map((note) => note.task_id).filter(Boolean))];
    return {
      synced: (await readNotesSync())?.synced ?? null,
      clients: await store.listClients({ status: 'all' }),
      projects: await store.listProjects({ status: 'all' }),
      tasks: await store.tasksByIds(taskIds),
      followUps: new Map((await store.listMeetingFollowUps()).map((row) => [row.note_id, row]))
    };
  };
  const showNote = async (note, options = {}) => presentNote(note, { ...await noteContext([note]), ...options });
  const findNote = async (id) => {
    const note = await store.getPmNote(id);
    return note && !note.deleted ? note : fail(404, 'Note not found');
  };
  const noteContent = (value) => {
    if (typeof value !== 'string') fail(400, 'A note\'s content has to be text');
    if (Buffer.byteLength(value) > noteLimits.bytes) fail(413, 'Keep a note under 1 MB');
    return value;
  };
  const conflict = async (note) => {
    const error = new HttpError(409, 'This note changed somewhere else since you opened it');
    error.note = note && !note.deleted ? await showNote(note) : null;
    throw error;
  };
  const dirOf = (notePath) => notePath.split('/').slice(0, -1).join('/').toLowerCase();
  const hasTie = (body) => ['task', 'project', 'client'].some((key) => body[key] !== undefined);
  // What a note is tied to, from `task`, `project` or `client` (the most specific one given). A task brings its project and
  // client, a project its client. None of them (or all null) is a standalone note.
  const tiesFrom = async (body) => {
    if (body.task) {
      const task = await findTask(body.task);
      return { task, project: task.project_id ? await store.getProject(task.project_id) : null, client: await store.getClient(task.client_id) };
    }
    if (body.project) {
      const project = await findProject(body.project);
      return { task: null, project, client: await store.getClient(project.client_id) };
    }
    if (body.client) return { task: null, project: null, client: await findClient(body.client) };
    return { task: null, project: null, client: null };
  };
  const tieColumns = ({ client, project, task }) => ({ client_id: client?.id ?? null, project_id: project?.id ?? null, task_id: task?.id ?? null });
  // A deleted note keeps its path (paths are unique), so a note moved to one needs `withDeleted`; a new note revives the deleted one instead.
  const takenPaths = async (except = null, { withDeleted = false } = {}) => new Set((await store.pmNoteVersions({ includeDeleted: withDeleted })).filter((note) => note.id !== except).map((note) => note.path.toLowerCase()));
  // The Mac copy of the notes. GET: the agent, the last sync, how many notes are waiting for the next one and how many are
  // conflict copies. POST: asks the agent to sync now (poll GET /launches/:id for the result). POST /report: the agent's
  // word on a sync it just did.
  v1.get('/notes/sync', async (req, res) => {
    const report = await readNotesSync();
    const notes = await store.pmNoteVersions();
    res.json({
      agent: await agentStatus(),
      last: report && { at: report.at, host: report.host, ok: report.ok, error: report.error, summary: report.summary, sent: report.sent, received: report.received, conflicts: report.conflicts, skipped: report.skipped ?? [] },
      notes: notes.length,
      waiting: report?.synced ? notes.filter((note) => macSync(note, report.synced) === 'waiting').length : null,
      conflict_copies: notes.filter((note) => isConflictCopy(note.path)).length
    });
  });
  v1.post('/notes/sync', async (req, res) => {
    if (!(await agentStatus()).online) fail(409, 'The notes sync runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const launch = await store.createLaunch({ action: 'notes-sync', title: 'Sync notes' });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.post('/notes/sync/report', async (req, res) => {
    const report = readSyncReport(req.body);
    const last = await readNotesSync();
    // A failed sync keeps what the last good one said about each file.
    if (!report.synced) report.synced = last?.synced ?? null;
    let value = JSON.stringify(report);
    // The setting is a TEXT column: past its limit, keep the status but not the per-note versions.
    if (value.length > 60_000) value = JSON.stringify({ ...report, synced: null });
    await store.setSetting('notes_sync', value);
    // The Mac repeats this every minute: only when it says something new (the time aside) is it a change.
    const said = (from) => from && JSON.stringify({ ...from, at: undefined });
    res.locals.unchanged = said(last) === said(JSON.parse(value));
    res.json({ ok: true });
  });
  // `q` keeps the notes whose title, text, file name, client or project has the words (case does not matter) and shows the words around
  // the match as `snippet`. The text is not sent unless `content=true`. `deleted=true` adds deleted notes (what `pm agent` needs to
  // follow deletes); `deleted=only` lists the ones deleted in the last 30 days, to restore. `limit` (500 at most) and `offset` page it.
  v1.get('/notes/pm', async (req, res) => {
    const client = req.query.client ? await findClient(req.query.client) : null;
    const project = req.query.project ? await findProject(req.query.project) : null;
    const task = req.query.task ? await findTask(req.query.task) : null;
    const needle = text(req.query.q);
    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 0, 0), 500) || null;
    const wantContent = req.query.content === 'true';
    const only = req.query.deleted === 'only';
    const notes = await store.listPmNotes({
      includeDeleted: req.query.deleted === 'true', onlyDeleted: only, deletedSince: only ? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 19).replace('T', ' ') : null,
      clientId: client?.id, projectId: project?.id, taskId: task?.id, q: needle, full: wantContent || Boolean(needle), limit, offset: Math.max(Math.trunc(Number(req.query.offset)) || 0, 0)
    });
    const context = await noteContext(notes);
    res.json(notes.map((note) => {
      const shown = presentNote(note, { ...context, content: wantContent, snippet: needle ?? true });
      return only ? { ...shown, deleted_at: note.updated_at } : shown;
    }));
  });
  // A conflict copy also carries the note it was made from (`conflict_of`, with its text, so the two can be compared), or null when that note is gone.
  v1.get('/notes/pm/:id', async (req, res) => {
    const note = await findNote(req.params.id);
    const shown = await showNote(note);
    if (!shown.conflict_copy) return res.json(shown);
    const original = await store.getPmNoteByPath(conflictOriginalPath(note.path));
    res.json({ ...shown, conflict_of: original && !original.deleted ? await showNote(original) : null });
  });
  // Settles a conflict copy: `keep: 'copy'` puts its text in the note it was made from (or, when that note is gone, makes the copy the note),
  // `keep: 'original'` leaves the note as it is. Either way the copy goes (its file with it, at the next sync). Answers with the note that is left.
  v1.post('/notes/pm/:id/resolve-conflict', async (req, res) => {
    const copy = await findNote(req.params.id);
    if (!isConflictCopy(copy.path)) fail(400, 'This note is not a conflict copy');
    const keep = ['copy', 'original'].includes(req.body?.keep) ? req.body.keep : fail(400, 'keep is copy or original');
    const originalPath = conflictOriginalPath(copy.path);
    const original = await store.getPmNoteByPath(originalPath);
    const there = original && !original.deleted ? original : null;
    if (!there) {
      if (keep === 'original') fail(409, 'The note this was copied from is gone: keep the copy instead');
      // The original is deleted but still holds its path: bring it back with the copy's text, rather than moving the copy onto a taken path.
      if (original) {
        const revived = await store.restorePmNote(original.id);
        const saved = revived && await store.updatePmNote(revived.id, { content: copy.content, hash: copy.hash, client_id: copy.client_id, project_id: copy.project_id, task_id: copy.task_id }, revived.version);
        if (!saved) await conflict(await store.getPmNote(original.id));
        await store.deletePmNote(copy.id, null);
        return res.json(await showNote(saved));
      }
      const promoted = await store.updatePmNote(copy.id, { path: originalPath }, copy.version);
      if (!promoted) await conflict(await store.getPmNote(copy.id));
      return res.json(await showNote(promoted));
    }
    let kept = there;
    if (keep === 'copy') {
      kept = await store.updatePmNote(there.id, { content: copy.content, hash: copy.hash }, there.version);
      if (!kept) await conflict(await store.getPmNote(there.id));
    }
    await store.deletePmNote(copy.id, null);
    res.json(await showNote(kept));
  });
  // The projects (not finished) and open tasks of the note's client, for the side of the note; only the project's when the note is tied to one.
  v1.get('/notes/pm/:id/outline', async (req, res) => {
    const note = await findNote(req.params.id);
    const client = note.client_id ? await store.getClient(note.client_id) : null;
    if (!client) return res.json(noteOutline(note));
    const projects = await store.listProjects({ clientId: client.id, status: 'all' });
    const tasks = await store.listTasks({ clientId: client.id, ...(note.project_id && { projectId: note.project_id }), state: 'open', limit: 2000 });
    res.json(noteOutline(note, { client, projects, tasks }));
  });
  // A new note tied to `task`, `project`, `client` or nothing, filed in its ties' folders and named from its title. With
  // `path` (a file you made on the Mac, sent by the agent) it goes there, tied by its folders unless ties are given.
  v1.post('/notes/pm', async (req, res) => {
    const body = req.body || {};
    const content = body.content === undefined ? null : noteContent(body.content);
    let notePath;
    let ties;
    if (body.path !== undefined) {
      notePath = cleanPmNotePath(body.path) || fail(400, 'A note path is a relative .md file');
      if (hasTie(body)) ties = await tiesFrom(body);
      else {
        const context = await noteContext();
        ties = { task: null, ...placeNote(notePath, context.clients, context.projects) };
      }
    } else {
      ties = await tiesFrom(body);
      notePath = freePath(pathFor(ties, fileNameFor(text(body.title) || 'Untitled', ties.task)), await takenPaths());
    }
    const initial = content ?? `# ${text(body.title) || 'Untitled'}\n\n`;
    const note = await store.createPmNote({ path: notePath, content: initial, hash: contentHash(initial), ...tieColumns(ties) });
    if (!note) await conflict(await store.getPmNoteByPath(notePath));
    // A note the Mac made for a meeting it recorded (`meeting: true`) waits for its follow-through, as one from the Meeting workflow does.
    if (body.meeting === true) await store.ensureMeetingFollowUp(note.id);
    res.status(201).json(await showNote(note));
  });
  // ------------------------------------------------------------------------------------------------------- workflows
  //
  // The Meeting workflow: a note for a client (and one of its projects), with an agenda, notes and action items to fill in.
  // `date` is the day it is for (YYYY-MM-DD, default today), `title` replaces "Meeting <date>", `attendees` (names, or { name, email }) fill the Attendees line.
  v1.post('/workflows/meeting', async (req, res) => {
    const body = req.body || {};
    const client = await findClient(body.client ?? fail(400, 'A meeting needs a client'));
    const project = body.project ? await findProject(body.project) : null;
    if (project && project.client_id !== client.id) fail(400, `${project.name} is not one of ${client.name}'s projects`);
    const date = body.date === undefined ? new Date().toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : fail(400, 'date has to be YYYY-MM-DD');
    const { title, content } = meetingNote({ title: text(body.title), date, client, project, attendees: body.attendees });
    const ties = { task: null, project, client };
    const notePath = freePath(pathFor(ties, fileNameFor(title)), await takenPaths());
    const note = await store.createPmNote({ path: notePath, content, hash: contentHash(content), ...tieColumns(ties) });
    if (!note) await conflict(await store.getPmNoteByPath(notePath));
    await store.ensureMeetingFollowUp(note.id);
    res.status(201).json(await showNote(note));
  });
  // Meeting follow-through: what the Workflow reads (the note, where it stands, who was there, the day) and the three things it asks for.
  // None of them makes a task or sends anything: AI proposes, the person ticks, and the tasks are made with POST /tasks, one by one.
  // The meetings still waiting for it, newest first (`status=pending`, the default; `done` and `skipped` list the others).
  v1.get('/workflows/meeting-followup', async (req, res) => {
    const status = ['pending', 'done', 'skipped'].includes(req.query.status) ? req.query.status : 'pending';
    const rows = await store.listMeetingFollowUps({ status });
    const notes = (await Promise.all(rows.map((row) => store.getPmNote(row.note_id)))).filter((note) => note && !note.deleted);
    const context = await noteContext(notes);
    res.json(notes.map((note) => presentNote(note, { ...context, content: false })));
  });
  v1.get('/workflows/meeting-followup/:note', async (req, res) => {
    const note = await showNote(await findNote(req.params.note));
    const row = await store.getMeetingFollowUp(note.id);
    res.json({ note, status: row?.status ?? null, tasks_created: row?.tasks_created ?? 0, attendees: meetingAttendees(note.content), date: meetingDate(note.content) });
  });
  v1.post('/workflows/meeting-followup/:note/tasks', async (req, res) => {
    const note = await showNote(await findNote(req.params.note));
    if (!String(note.content ?? '').trim()) fail(400, 'The note is empty: write something first');
    if (String(note.content).length > noteTasksLimit) fail(400, 'The note is longer than 100,000 characters: highlight the part to turn into tasks');
    if (!(await agentStatus()).ai_online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const project = note.project ? await store.getProject(note.project.id) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const request = followUpTasksRequest({ note, project, meetingDay: meetingDate(note.content) ?? new Date().toISOString().slice(0, 10), model: planning.claude_model || null });
    // The same kind of launch as tasks from a note, so GET /notes/pm/suggestions/:launch reads it.
    const launch = await store.createLaunch({ projectId: project?.id ?? null, action: 'ai', title: `Follow-up tasks from ${note.title}`, options: { purpose: 'note-tasks', followup: true, note_id: note.id, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.post('/workflows/meeting-followup/:note/recap', async (req, res) => {
    const note = await showNote(await findNote(req.params.note));
    if (!String(note.content ?? '').trim()) fail(400, 'The note is empty: write something first');
    const launch = await createDraft({
      store, agentStatus, userId: req.authUserId ?? null, purpose: 'meeting-recap', title: `Recap of ${note.title}`, projectId: note.project?.id ?? null, ref: note.id,
      build: (model) => recapRequest({ note, attendees: meetingAttendees(note.content), clientName: note.client?.name ?? null, model })
    });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  // How the follow-through ended: `done` (with how many tasks were made, and whether a recap was drafted) or `skipped`.
  v1.post('/workflows/meeting-followup/:note/finish', async (req, res) => {
    const note = await findNote(req.params.note);
    const status = ['done', 'skipped'].includes(req.body?.status) ? req.body.status : fail(400, 'status is done or skipped');
    const made = Number(req.body?.tasks_created ?? 0);
    if (!Number.isInteger(made) || made < 0 || made > 100) fail(400, 'tasks_created is a number from 0 to 100');
    res.json(await store.finishMeetingFollowUp(note.id, { status, tasks_created: made, recap: req.body?.recap === true }));
  });
  // Saves the text and/or reties the note (`task`, `project` or `client`; all null for standalone), which moves its file.
  v1.put('/notes/pm/:id', async (req, res) => {
    const body = req.body || {};
    const current = await findNote(req.params.id);
    const changes = {};
    if (body.content !== undefined) Object.assign(changes, { content: noteContent(body.content), hash: contentHash(body.content) });
    if (body.path !== undefined) changes.path = cleanPmNotePath(body.path) || fail(400, 'A note path is a relative .md file');
    // `name`: the file's new name (what you see as the title is the text's first heading), in the folder it is in.
    if (body.name !== undefined) {
      const name = text(body.name) || fail(400, 'A note needs a name');
      const task = current.task_id ? await store.getTask(current.task_id) : null;
      const wanted = [...current.path.split('/').slice(0, -1), fileNameFor(name, task)].join('/');
      const clean = cleanPmNotePath(wanted) || fail(400, 'That name does not make a file name');
      // A change of letter case is the same name to the database, and still this note's own.
      if (clean.toLowerCase() !== current.path.toLowerCase() && (await takenPaths(current.id, { withDeleted: true })).has(clean.toLowerCase())) fail(409, 'Another note already has that name');
      changes.path = clean;
    }
    // A file the Mac moved to another folder (`place`) is tied by its new folders, as one made there would be; a rename in place keeps its ties.
    if (body.place === true && body.path !== undefined && !hasTie(body) && dirOf(changes.path) !== dirOf(current.path)) {
      const context = await noteContext();
      Object.assign(changes, tieColumns({ task: null, ...placeNote(changes.path, context.clients, context.projects) }));
    }
    if (hasTie(body)) {
      const ties = await tiesFrom(body);
      Object.assign(changes, tieColumns(ties));
      if (body.path === undefined) {
        // Same file name, in the new ties' folders; a task's key in front of it follows the task.
        const oldTask = current.task_id ? await store.getTask(current.task_id) : null;
        let stem = current.path.split('/').pop().replace(/\.md$/i, '');
        const oldKey = oldTask ? taskKey(oldTask) : '';
        if (oldKey && stem.startsWith(`${oldKey} `)) stem = stem.slice(oldKey.length + 1);
        const wanted = pathFor(ties, fileNameFor(stem, ties.task));
        changes.path = wanted.toLowerCase() === current.path.toLowerCase() ? current.path : freePath(wanted, await takenPaths(current.id, { withDeleted: true }));
      }
    }
    if (!Object.keys(changes).length) return res.json(await showNote(current));
    // A save that was already applied (its answer was lost on the way back, so the client sent it again) is not a conflict with itself.
    if (body.base_version != null && Number(body.base_version) !== current.version && changes.content === current.content
      && Object.keys(changes).every((key) => key === 'content' || key === 'hash')) return res.json(await showNote(current));
    const saved = await store.updatePmNote(current.id, changes, body.base_version ?? null)
      .catch((error) => (error.code === 'ER_DUP_ENTRY' ? fail(409, 'Another note already has that name') : Promise.reject(error)));
    if (!saved) await conflict(await store.getPmNote(current.id));
    res.json(await showNote(saved));
  });
  // Brings a deleted note back, in the same place (its file returns to your Mac at the next sync).
  v1.post('/notes/pm/:id/restore', async (req, res) => {
    const note = await store.getPmNote(req.params.id) || fail(404, 'Note not found');
    if (!note.deleted) return res.json(await showNote(note));
    res.json(await showNote(await store.restorePmNote(note.id) || fail(404, 'Note not found')));
  });
  v1.delete('/notes/pm/:id', async (req, res) => {
    const current = await findNote(req.params.id);
    if (!await store.deletePmNote(current.id, req.query.base_version ?? null)) await conflict(await store.getPmNote(current.id));
    res.status(204).end();
  });
  // Highlighted text (or the whole note) → tasks: AI (run by `pm agent`, like plans) proposes them; you review them and create the ones you
  // want with POST /tasks. The answer is read with GET /notes/pm/suggestions/:launch.
  v1.post('/notes/pm/:id/tasks', async (req, res) => {
    const note = await showNote(await findNote(req.params.id));
    // Nothing highlighted: the whole note.
    const highlighted = String(req.body?.selection ?? '').trim();
    const selection = highlighted || String(note.content ?? '').trim() || fail(400, 'The note is empty: write something first');
    if (selection.length > noteTasksLimit) fail(400, highlighted ? 'Highlight less text: up to 100,000 characters' : 'The note is longer than 100,000 characters: highlight the part to turn into tasks');
    if (!(await agentStatus()).ai_online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const project = note.project ? await store.getProject(note.project.id) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const request = noteTasksRequest({ selection, note, project, model: planning.claude_model || null, whole: !highlighted });
    const launch = await store.createLaunch({ projectId: project?.id ?? null, action: 'ai', title: `Tasks from ${note.title}`, options: { purpose: 'note-tasks', note_id: note.id, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  // The same for text that is not in a note (what was selected in another app, from the Mac's New task shortcut): { text, project? }. `project` is only
  // context for AI. It is read with GET /notes/pm/suggestions/:launch too (no note_id).
  v1.post('/tasks/from-text', async (req, res) => {
    const passage = String(req.body?.text ?? '').trim() || fail(400, 'There is no text to make tasks from');
    if (passage.length > noteTasksLimit) fail(400, 'Use less text: up to 100,000 characters');
    if (!(await agentStatus()).ai_online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const project = req.body?.project ? await findProject(req.body.project) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const request = noteTasksRequest({ selection: passage, project, model: planning.claude_model || null });
    const launch = await store.createLaunch({ projectId: project?.id ?? null, action: 'ai', title: 'Tasks from text', options: { purpose: 'note-tasks', request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.get('/notes/pm/suggestions/:launch', async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'note-tasks') fail(404, 'Suggestion not found');
    const project = launch.project_id ? await store.getProject(launch.project_id) : null;
    res.json({
      id: launch.id, status: launch.status, note_id: launch.options.note_id, project: project ? { id: project.id, name: project.name, client_slug: project.client_slug } : null,
      tasks: launch.status === 'done' ? readNoteTasks(launch.output) : [],
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'pm agent did not pick this up. Is it running?' : null
    });
  });
  // A call transcript (recorded and transcribed by the Mac app) → AI's Summary, Decisions and Action items, or its guess at who
  // Speaker 1, 2… are. Both run through `pm agent`, like tasks from a note, and are read with GET /notes/pm/ai/:launch.
  const askAboutTranscript = async (req, purpose, build, title) => {
    const note = await showNote(await findNote(req.params.id));
    const transcript = String(note.content ?? '').trim() || fail(400, 'The note is empty');
    if (transcript.length > transcriptLimit) fail(400, 'The transcript is too long for AI');
    if (!(await agentStatus()).ai_online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const extra = build(note, transcript, planning.claude_model || null);
    return store.createLaunch({ projectId: note.project?.id ?? null, action: 'ai', title: `${title} ${note.title}`, options: { purpose, note_id: note.id, ...extra } });
  };
  v1.post('/notes/pm/:id/call-summary', async (req, res) => {
    const launch = await askAboutTranscript(req, 'call-summary', (note, transcript, model) => ({ request: callSummaryRequest({ note, transcript, model }) }), 'Summary of');
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.post('/notes/pm/:id/speaker-names', async (req, res) => {
    const launch = await askAboutTranscript(req, 'speaker-names', (note, transcript, model) => {
      const labels = speakerLabels(transcript);
      if (!labels.length) fail(400, 'This note has no Speaker 1, 2… to name');
      return { labels, request: speakerNamesRequest({ note, transcript, labels, model }) };
    }, 'Speaker names for');
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.get('/notes/pm/ai/:launch', async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    const purpose = launch?.options?.purpose;
    if (!launch || launch.action !== 'ai' || !['call-summary', 'speaker-names'].includes(purpose)) fail(404, 'Answer not found');
    const done = launch.status === 'done';
    res.json({
      id: launch.id, status: launch.status, purpose, note_id: launch.options.note_id,
      summary: done && purpose === 'call-summary' ? readCallSummary(launch.output) : null,
      speakers: done && purpose === 'speaker-names' ? readSpeakerNames(launch.output, launch.options.labels ?? []) : null,
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'pm agent did not pick this up. Is it running?' : null
    });
  });
}
