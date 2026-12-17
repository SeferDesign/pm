// What the Workflows have to say to a client without being asked: `GET /overview` carries it with what the apps already read, so the
// launcher's empty state can say "Meeting notes with no follow-up yet" or "Acme's pause ended" without a request of its own. Each Workflow
// adds its key here; every one is small (a count and a few lines), never a list to page through.
import { presentNote } from '../pm-notes.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { dayOf } from '../planning/time.js';

/** How many notes the line names (the newest ones). */
const newest = 3;

/** A meeting older than this is no longer nagged about (it can still be followed up from its note). */
const staleAfterDays = 30;

/** Meeting notes still waiting for their follow-through: how many, and the newest few (what the launcher opens). */
async function followUps(store) {
  const cutoff = Date.now() - staleAfterDays * 86400000;
  const pending = (await store.listMeetingFollowUps({ status: 'pending' })).filter((row) => new Date(row.created_at).getTime() >= cutoff);
  if (!pending.length) return { count: 0, notes: [] };
  const notes = [];
  for (const row of pending.slice(0, newest)) {
    const note = await store.getPmNote(row.note_id);
    if (note && !note.deleted) notes.push({ id: note.id, title: presentNote(note, { content: false }).title });
  }
  return { count: pending.length, notes };
}

/** Clients that are paused or handed off (an open pause), each with the day it ends. `ended` says that day has come: time to resume. */
async function paused(store) {
  const open = await store.listClientPauses({ status: 'open' });
  if (!open.length) return [];
  const today = dayOf(Date.now(), planningZone(await loadPlanning(store, null)));
  const clients = new Map((await store.listClients({ status: 'all' })).map((client) => [client.id, client]));
  return open.filter((pause) => clients.has(pause.client_id)).map((pause) => {
    const client = clients.get(pause.client_id);
    return { pause_id: pause.id, client: { id: client.id, slug: client.slug, name: client.name }, kind: pause.kind, starts_on: pause.starts_on, ends_on: pause.ends_on, handed_to: pause.handed_to, ended: Boolean(pause.ends_on && pause.ends_on <= today) };
  });
}

export async function workflowNotices(store) {
  return { follow_ups: await followUps(store), paused: await paused(store) };
}
