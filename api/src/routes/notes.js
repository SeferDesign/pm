import { callSummaryRequest, cleanPmNotePath, contentHash, fileNameFor, freePath, isConflictCopy, macSync, meetingNote, noteLimits, noteOutline, noteTasksLimit, noteTasksRequest, pathFor, placeNote, presentNote, readCallSummary, readNoteTasks, readSpeakerNames, readSyncReport, speakerLabels, speakerNamesRequest, taskKey, transcriptLimit } from '../pm-notes.js';
import { findUnlinked, listNotesFiles, notesKind } from '../sources/markdown.js';
import { loadPlanning } from '../planning/settings.js';
import { replaceNotes } from '../notes-ingest.js';
import { HttpError, fail, route, text } from './inputs.js';

export function notesRoutes({ agentStatus, findClient, findProject, findTask, settings, store, sync, v1 }) {
  // ---------------------------------------------------------------------------------------------------------- notes
  //
  // A client's or project's notes are a document or a folder in the notes folder. A project without its own uses its
  // client's, and says so (`fallback`).

  const notesFor = async (path, fallback) => {
    if (!settings.notesRoot) return { path: null, kind: null, fallback, files: [] };
    if (!path) return { path: null, kind: null, fallback, files: [] };
    return { path, kind: await notesKind(settings.notesRoot, path), fallback, files: await listNotesFiles(settings.notesRoot, path) };
  };
  v1.get('/clients/:ref/notes', route(async (req, res) => {
    const client = await findClient(req.params.ref);
    res.json(await notesFor(client.notes_folder, false));
  }));
  v1.get('/projects/:ref/notes', route(async (req, res) => {
    const project = await findProject(req.params.ref);
    if (project.notes_file) return res.json(await notesFor(project.notes_file, false));
    const client = await findClient(project.client_id);
    return res.json(await notesFor(client.notes_folder, Boolean(client.notes_folder)));
  }));
  // `pm agent` sends the notes folder's markdown files when this pm cannot read it (the cloud one). The folder is replaced by
  // what is sent, then the notes are linked to clients again.
  v1.put('/notes/snapshot', route(async (req, res) => {
    if (!settings.notesFromAgent || !settings.notesRoot) fail(409, 'This pm reads the notes folder directly, so nothing needs to be sent');
    const files = Array.isArray(req.body?.files) ? req.body.files : fail(400, 'files is required');
    const result = await replaceNotes(settings.notesRoot, files);
    if (text(req.body.root)) await store.setSetting('notes_root_host', text(req.body.root).slice(0, 500));
    const synced = await sync({ sources: ['markdown'] }).catch((error) => ({ error: error.message }));
    res.json({ ...result, synced });
  }));
  // Documents and folders in the notes folder that no client has yet, to turn into clients or link to one.
  v1.get('/notes/unlinked', route(async (req, res) => {
    if (!settings.notesRoot) return res.json([]);
    const claimed = new Set();
    for (const client of await store.listClients({ includeArchived: true })) if (client.notes_folder) claimed.add(client.notes_folder);
    for (const project of await store.listProjects({ status: 'all' })) if (project.notes_file) claimed.add(project.notes_file);
    return res.json(await findUnlinked(settings.notesRoot, claimed));
  }));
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
      clients: await store.listClients({ includeArchived: true }),
      projects: await store.listProjects({ status: 'all' }),
      tasks: (await Promise.all(taskIds.map((id) => store.getTask(id)))).filter(Boolean)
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
  const takenPaths = async (except = null) => new Set((await store.listPmNotes({ includeDeleted: false })).filter((note) => note.id !== except).map((note) => note.path.toLowerCase()));
  // The Mac copy of the notes. GET: the agent, the last sync, how many notes are waiting for the next one and how many are
  // conflict copies. POST: asks the agent to sync now (poll GET /launches/:id for the result). POST /report: the agent's
  // word on a sync it just did.
  v1.get('/notes/sync', route(async (req, res) => {
    const report = await readNotesSync();
    const notes = await store.pmNoteVersions();
    res.json({
      agent: await agentStatus(),
      last: report && { at: report.at, host: report.host, ok: report.ok, error: report.error, summary: report.summary, sent: report.sent, received: report.received, conflicts: report.conflicts },
      notes: notes.length,
      waiting: report?.synced ? notes.filter((note) => macSync(note, report.synced) === 'waiting').length : null,
      conflict_copies: notes.filter((note) => isConflictCopy(note.path)).length
    });
  }));
  v1.post('/notes/sync', route(async (req, res) => {
    if (!(await agentStatus()).online) fail(409, 'The notes sync runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const launch = await store.createLaunch({ action: 'notes-sync', title: 'Sync notes' });
    res.status(202).json({ id: launch.id, status: launch.status });
  }));
  v1.post('/notes/sync/report', route(async (req, res) => {
    const report = readSyncReport(req.body);
    // A failed sync keeps what the last good one said about each file.
    if (!report.synced) report.synced = (await readNotesSync())?.synced ?? null;
    let value = JSON.stringify(report);
    // The setting is a TEXT column: past its limit, keep the status but not the per-note versions.
    if (value.length > 60_000) value = JSON.stringify({ ...report, synced: null });
    await store.setSetting('notes_sync', value);
    res.json({ ok: true });
  }));
  v1.get('/notes/pm', route(async (req, res) => {
    const client = req.query.client ? await findClient(req.query.client) : null;
    const project = req.query.project ? await findProject(req.query.project) : null;
    const task = req.query.task ? await findTask(req.query.task) : null;
    const notes = await store.listPmNotes({ includeDeleted: req.query.deleted === 'true', clientId: client?.id, projectId: project?.id, taskId: task?.id });
    const context = await noteContext(notes);
    // `q` keeps the notes whose title, text, client or project has the words (case does not matter); the text is not sent unless asked for.
    const needle = text(req.query.q)?.toLowerCase();
    const shown = notes.map((note) => presentNote(note, { ...context, content: true }));
    const found = needle ? shown.filter((note) => [note.title, note.content, note.client?.name, note.project?.name].some((field) => field?.toLowerCase().includes(needle))) : shown;
    res.json(req.query.content === 'true' ? found : found.map(({ content, ...note }) => note));
  }));
  v1.get('/notes/pm/:id', route(async (req, res) => res.json(await showNote(await findNote(req.params.id)))));
  // The projects (not finished) and open tasks of the note's client, for the side of the note; only the project's when the note is tied to one.
  v1.get('/notes/pm/:id/outline', route(async (req, res) => {
    const note = await findNote(req.params.id);
    const client = note.client_id ? await store.getClient(note.client_id) : null;
    if (!client) return res.json(noteOutline(note));
    const projects = await store.listProjects({ clientId: client.id, status: 'all' });
    const tasks = await store.listTasks({ clientId: client.id, ...(note.project_id && { projectId: note.project_id }), state: 'open', limit: 2000 });
    res.json(noteOutline(note, { client, projects, tasks }));
  }));
  // A new note tied to `task`, `project`, `client` or nothing, filed in its ties' folders and named from its title. With
  // `path` (a file you made on the Mac, sent by the agent) it goes there, tied by its folders unless ties are given.
  v1.post('/notes/pm', route(async (req, res) => {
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
    res.status(201).json(await showNote(note));
  }));
  // ------------------------------------------------------------------------------------------------------- workflows
  //
  // The Meeting workflow: a note for a client (and one of its projects), with an agenda, notes and action items to fill in.
  // `date` is the day it is for (YYYY-MM-DD, default today), `title` replaces "Meeting <date>".
  v1.post('/workflows/meeting', route(async (req, res) => {
    const body = req.body || {};
    const client = await findClient(body.client ?? fail(400, 'A meeting needs a client'));
    const project = body.project ? await findProject(body.project) : null;
    if (project && project.client_id !== client.id) fail(400, `${project.name} is not one of ${client.name}'s projects`);
    const date = body.date === undefined ? new Date().toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : fail(400, 'date has to be YYYY-MM-DD');
    const { title, content } = meetingNote({ title: text(body.title), date, client, project });
    const ties = { task: null, project, client };
    const notePath = freePath(pathFor(ties, fileNameFor(title)), await takenPaths());
    const note = await store.createPmNote({ path: notePath, content, hash: contentHash(content), ...tieColumns(ties) });
    if (!note) await conflict(await store.getPmNoteByPath(notePath));
    res.status(201).json(await showNote(note));
  }));
  // Saves the text and/or reties the note (`task`, `project` or `client`; all null for standalone), which moves its file.
  v1.put('/notes/pm/:id', route(async (req, res) => {
    const body = req.body || {};
    const current = await findNote(req.params.id);
    const changes = {};
    if (body.content !== undefined) Object.assign(changes, { content: noteContent(body.content), hash: contentHash(body.content) });
    if (body.path !== undefined) changes.path = cleanPmNotePath(body.path) || fail(400, 'A note path is a relative .md file');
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
        changes.path = wanted.toLowerCase() === current.path.toLowerCase() ? current.path : freePath(wanted, await takenPaths(current.id));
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
  }));
  v1.delete('/notes/pm/:id', route(async (req, res) => {
    const current = await findNote(req.params.id);
    if (!await store.deletePmNote(current.id, req.query.base_version ?? null)) await conflict(await store.getPmNote(current.id));
    res.status(204).end();
  }));
  // Highlighted text (or the whole note) → tasks: AI (run by `pm agent`, like plans) proposes them; you review them and create the ones you
  // want with POST /tasks. The answer is read with GET /notes/pm/suggestions/:launch.
  v1.post('/notes/pm/:id/tasks', route(async (req, res) => {
    const note = await showNote(await findNote(req.params.id));
    // Nothing highlighted: the whole note.
    const highlighted = String(req.body?.selection ?? '').trim();
    const selection = highlighted || String(note.content ?? '').trim() || fail(400, 'The note is empty: write something first');
    if (selection.length > noteTasksLimit) fail(400, highlighted ? 'Highlight less text: up to 100,000 characters' : 'The note is longer than 100,000 characters: highlight the part to turn into tasks');
    if (!(await agentStatus()).online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const project = note.project ? await store.getProject(note.project.id) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const request = noteTasksRequest({ selection, note, project, model: planning.claude_model || null, whole: !highlighted });
    const launch = await store.createLaunch({ projectId: project?.id ?? null, action: 'ai', title: `Tasks from ${note.title}`, options: { purpose: 'note-tasks', note_id: note.id, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  }));
  v1.get('/notes/pm/suggestions/:launch', route(async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'note-tasks') fail(404, 'Suggestion not found');
    const project = launch.project_id ? await store.getProject(launch.project_id) : null;
    res.json({
      id: launch.id, status: launch.status, note_id: launch.options.note_id, project: project ? { id: project.id, name: project.name, client_slug: project.client_slug } : null,
      tasks: launch.status === 'done' ? readNoteTasks(launch.output) : [],
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'pm agent did not pick this up. Is it running?' : null
    });
  }));
  // A call transcript (recorded and transcribed by the Mac app) → AI's Summary, Decisions and Action items, or its guess at who
  // Speaker 1, 2… are. Both run through `pm agent`, like tasks from a note, and are read with GET /notes/pm/ai/:launch.
  const askAboutTranscript = async (req, purpose, build, title) => {
    const note = await showNote(await findNote(req.params.id));
    const transcript = String(note.content ?? '').trim() || fail(400, 'The note is empty');
    if (transcript.length > transcriptLimit) fail(400, 'The transcript is too long for AI');
    if (!(await agentStatus()).online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const extra = build(note, transcript, planning.claude_model || null);
    return store.createLaunch({ projectId: note.project?.id ?? null, action: 'ai', title: `${title} ${note.title}`, options: { purpose, note_id: note.id, ...extra } });
  };
  v1.post('/notes/pm/:id/call-summary', route(async (req, res) => {
    const launch = await askAboutTranscript(req, 'call-summary', (note, transcript, model) => ({ request: callSummaryRequest({ note, transcript, model }) }), 'Summary of');
    res.status(202).json({ id: launch.id, status: launch.status });
  }));
  v1.post('/notes/pm/:id/speaker-names', route(async (req, res) => {
    const launch = await askAboutTranscript(req, 'speaker-names', (note, transcript, model) => {
      const labels = speakerLabels(transcript);
      if (!labels.length) fail(400, 'This note has no Speaker 1, 2… to name');
      return { labels, request: speakerNamesRequest({ note, transcript, labels, model }) };
    }, 'Speaker names for');
    res.status(202).json({ id: launch.id, status: launch.status });
  }));
  v1.get('/notes/pm/ai/:launch', route(async (req, res) => {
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
  }));
}
