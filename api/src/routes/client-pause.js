// Hand off / pause a client (the Workflow, workflows/client-pause.js): the checklist, the AI drafts, applying the decisions and resuming.
import { contentHash, fileNameFor, freePath, pathFor } from '../pm-notes.js';
import { localeOf, addDays, dayOf } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { applyDecisions, askPauseDraft, pauseChecklist, pauseKinds, readDecisions, resumeDecisions } from '../workflows/client-pause.js';
import { fail, text } from './inputs.js';

export function clientPauseRoutes({ agentStatus, changeTask, credentialsNow, fetch, findClient, google, store, v1 }) {
  const deps = async (req) => ({ locale: localeOf(req?.headers['accept-language']), userId: req.authUserId ?? null, store, credentials: await credentialsNow(), fetch, google, agentOnline: async () => (await agentStatus()).ai_online });
  const range = async (req, source) => {
    const planning = await loadPlanning(store, req.authUserId ?? null);
    const today = dayOf(Date.now(), planningZone(planning));
    const from = source.from ?? today;
    const to = source.to ?? null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || (to !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(to)))) fail(400, 'from and to have to be days like 2026-12-31');
    if (to !== null && to < from) fail(400, 'to is before from');
    return { from, to, today };
  };

  // What there is to decide: the client's open tasks (open, waiting, in review), the events in the range that may involve it, and its open pause.
  v1.get('/workflows/client-pause/:client', async (req, res) => {
    const client = await findClient(req.params.client);
    // `brief=true`: only the client and its open pause (what a client's page needs for its banner), without reading calendars.
    if (req.query.brief === 'true') return res.json({ client: { id: client.id, slug: client.slug, name: client.name, status: client.status }, pause: (await store.listClientPauses({ clientId: client.id, status: 'open' }))[0] ?? null });
    const { from, to, today } = await range(req, req.query);
    res.json({ ...await pauseChecklist(await deps(req), client, { from, to: to ?? addDays(from, 13) }), today });
  });

  // A draft of the status note (`handoff-note`) or the away message (`away-message`), read from GET /workflows/drafts/:launch. Nothing is saved or sent.
  v1.post('/workflows/client-pause/:client/draft', async (req, res) => {
    const client = await findClient(req.params.client);
    const body = req.body || {};
    const { from, to } = await range(req, body);
    const handedTo = text(body.handed_to) || null;
    const decisions = readDecisions({ ...body, confirm_drops: true }, { to, handedTo });
    const titles = new Map((await Promise.all(decisions.map((item) => store.getTask(item.task_id)))).filter(Boolean).map((task) => [task.id, task.title]));
    const items = decisions.map((item) => ({ ...item, title: titles.get(item.task_id) ?? `Task ${item.task_id}` }));
    const events = (await pauseChecklist(await deps(req), client, { from, to: to ?? addDays(from, 13) })).events;
    const launch = await askPauseDraft({ store, agentStatus, userId: req.authUserId ?? null }, body.purpose, { client, kind: pauseKinds.includes(body.kind) ? body.kind : 'pause', from, to, handedTo, items, events });
    res.status(202).json({ id: launch.id, status: launch.status });
  });

  // Applies the decisions. Nothing is written before this: the tasks are changed one by one (a failure is reported, the rest go on), the status note is
  // saved as a note on the client, the client is set to paused (unless `set_status` is false) and the pause is recorded for resuming.
  v1.post('/workflows/client-pause/:client/apply', async (req, res) => {
    const client = await findClient(req.params.client);
    const body = req.body || {};
    const kind = pauseKinds.includes(body.kind) ? body.kind : fail(400, `kind must be one of ${pauseKinds.join(', ')}`);
    const { from, to } = await range(req, body);
    const handedTo = text(body.handed_to) || null;
    if (kind === 'handoff' && !handedTo) fail(400, 'A hand-off needs handed_to: who takes the client');
    const decisions = readDecisions(body, { to, handedTo });
    if ((await store.listClientPauses({ clientId: client.id, status: 'open' })).length) fail(409, `${client.name} is already paused or handed off: resume it first`);
    const { results, kept } = await applyDecisions({ store, changeTask }, client, decisions, handedTo);

    let note = null;
    const noteText = body.note && String(body.note.content ?? '').trim();
    if (noteText) {
      const title = text(body.note.title) || `${client.name}: status note ${from}`;
      const taken = new Set((await store.pmNoteVersions()).map((item) => item.path.toLowerCase()));
      const content = `# ${title}\n\n${String(body.note.content).trim()}\n`;
      note = await store.createPmNote({ path: freePath(pathFor({ task: null, project: null, client }, fileNameFor(title)), taken), content, hash: contentHash(content), client_id: client.id });
    }
    if (body.set_status !== false) await store.updateClient(client.id, { status: 'paused' });
    const pause = await store.createClientPause({ client_id: client.id, kind, starts_on: from, ends_on: to, handed_to: handedTo, note_id: note?.id ?? null, decisions: kept });
    res.status(201).json({ pause, results, failed: results.filter((item) => !item.ok).length, note: note ? { id: note.id, path: note.path } : null, client: await store.getClient(client.id) });
  });

  // Ends the open pause: wakes what *this* pause set aside (and still is), brings the client back to active, and closes the record. `reopen` lists
  // dropped tasks to open again. What was handed over stays handed over, and is listed.
  v1.post('/workflows/client-pause/:client/resume', async (req, res) => {
    const client = await findClient(req.params.client);
    const [pause] = await store.listClientPauses({ clientId: client.id, status: 'open' });
    if (!pause) fail(404, `${client.name} has no pause to resume`);
    const reopen = Array.isArray(req.body?.reopen) ? req.body.reopen.map(Number) : [];
    const outcome = await resumeDecisions({ store, changeTask }, pause, { reopen });
    if (client.status === 'paused') await store.updateClient(client.id, { status: 'active' });
    res.json({ pause: await store.resumeClientPause(pause.id), ...outcome, client: await store.getClient(client.id) });
  });
}
