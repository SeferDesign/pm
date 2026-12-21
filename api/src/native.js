// Tasks that live in pm itself (SDC-288), the `pm` source: a task made and kept in pm's own database, with no other system behind it. It is
// one source among the others (GitHub, ClickUp, Linear, Jira), so a project can follow Linear, keep tasks in pm, or both: the scopes differ
// (`linear:project:<id>`, `pm:project:<id>`), and a sync never reads or retires a task of this source (`sourceNames` in sync.js leaves it out).
//
// A task's identifier is `<KEY>-<n>` (SDC-12): the key is its project's `task_key`, the number the next one from a counter shared by every
// project that uses the key (so two projects of one key never hand out the same identifier, as two Linear projects of a team do not).
// Changing a task needs no other system, so each writer here has nothing to do beyond saying what the change means; the route keeps what
// pm holds.

export const nativeSource = 'pm';

const keyPattern = /^[A-Z][A-Z0-9]{1,9}$/;

/** A task key as typed ("sdc", " Web "), as one pm accepts (two to ten letters or digits, starting with a letter), or null. */
export function normalizeTaskKey(value) {
  const key = String(value ?? '').trim().toUpperCase();
  return keyPattern.test(key) ? key : null;
}

/**
 * A key for a project that has none: the initials of its name's words ("Site Rebuild" is SR), else the first three letters of
 * a one-word name ("Acme" is ACM). Never empty, and always starts with a letter.
 */
export function deriveTaskKey(name) {
  const words = String(name ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  const letters = (text) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  let key = (words.length > 1 ? words.map((word) => letters(word)[0]).join('') : letters(words[0] ?? '').slice(0, 3)).slice(0, 6);
  if (!/^[A-Z]/.test(key)) key = `T${key}`;
  return key.length >= 2 ? key : `${key}K`;
}

/** The number in an identifier of this key (`SDC-12` of key SDC is 12), or null when it is not one of its identifiers. */
export function numberOfIdentifier(key, identifier) {
  const found = String(identifier ?? '').toUpperCase().match(/^([A-Z][A-Z0-9]*)-(\d+)$/);
  return found && found[1] === key ? Number(found[2]) : null;
}

/** What pm calls a task's status in each state of its own (a task of another source takes the source's words). */
export const nativeStatusNames = { open: 'Open', in_progress: 'In progress', done: 'Done', dropped: 'Not planned' };
const holdWords = { in_review: 'in review', waiting: 'waiting' };

/** A project's task key, made and kept when it has none yet. */
export async function taskKeyOf(store, project) {
  if (project.task_key) return project.task_key;
  const key = deriveTaskKey(project.name);
  await store.updateProject(project.id, { task_key: key });
  return key;
}

/**
 * A task made in pm, as the sync stores tasks (the route files it under its client, project and scope). `actor` is who made it: the author,
 * and the assignee when `assignToMe`.
 */
export async function createNativeTask(store, project, { title, body = null, assignToMe = true, dueDate = null, parent = null }, { actor = null } = {}) {
  const key = await taskKeyOf(store, project);
  let identifier = null;
  // The counter never repeats a number, but a number that was taken by hand (a conversion, an import) is skipped rather than overwritten.
  for (let attempt = 0; attempt < 20 && !identifier; attempt += 1) {
    const candidate = `${key}-${await store.nextTaskNumber(key)}`;
    if (!await store.getTaskByExternalId(nativeSource, candidate)) identifier = candidate;
  }
  if (!identifier) throw Object.assign(new Error('pm could not find a free task number'), { status: 503 });
  const now = new Date().toISOString();
  return {
    external_id: identifier, kind: 'task', title, body, status: nativeStatusNames.open, state: 'open', url: null,
    labels: [], assignees: assignToMe && actor ? [actor] : [], priority: null, due_date: dueDate,
    source_created_at: now, source_updated_at: now, section: project.name, author: actor,
    parent_external_id: parent?.external_id ?? null, parent_title: parent?.title ?? null
  };
}

/** Start, finish, reopen or drop: nothing is written anywhere else, so it answers what pm keeps. Holds are pm's own marks. */
export async function nativeChange(task, status) {
  if (task.kind === 'pr') throw Object.assign(new Error('Merge or close pull requests on GitHub'), { status: 409, final: true });
  if (holdWords[status]) return { pmOnly: true, status: task.status, message: `Marked ${task.external_id} ${holdWords[status]}` };
  const message = { open: `Reopened ${task.external_id}`, in_progress: `Started ${task.external_id}`, done: `Finished ${task.external_id}`, dropped: `Dropped ${task.external_id}` }[status];
  return { status: nativeStatusNames[status], message };
}

/** The writers that change nothing outside pm: pm keeps the value itself once the writer has answered. */
export const nativeNothing = async () => ({});
export const nativeDelete = async (task) => ({ message: `Deleted ${task.external_id}` });

/** The name pm puts on what a person does (the author of a task, an assignee, a comment): their first and last name, else the front of their email. Null for no one (the shared development token). */
export async function actorNameOf(store, userId) {
  if (!userId) return null;
  const user = await store.getUserProfile(userId).catch(() => null);
  if (!user) return null;
  return [user.first_name, user.last_name].map((part) => String(part || '').trim()).filter(Boolean).join(' ') || String(user.email || '').split('@')[0] || null;
}

const clean = (values, { max, length, name }) => {
  if (!Array.isArray(values) || values.some((value) => typeof value !== 'string')) throw Object.assign(new Error(`${name} must be a list of text`), { status: 400 });
  const found = [];
  for (const value of values.map((item) => item.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    if (value.length > length) throw Object.assign(new Error(`Keep each of ${name} under ${length} characters`), { status: 400 });
    if (!found.some((known) => known.toLowerCase() === value.toLowerCase())) found.push(value);
  }
  if (found.length > max) throw Object.assign(new Error(`A task can have at most ${max} of ${name}`), { status: 400 });
  return found;
};

/** What a request says about a task made in pm's labels (`labels`) and who has it (`assignees`, names): the lists to keep. Nothing for what it does not say. */
export function nativeListsInput(body) {
  return {
    ...(body.labels !== undefined && { labels: clean(body.labels, { max: 20, length: 50, name: 'labels' }) }),
    ...(body.assignees !== undefined && { assignees: clean(body.assignees, { max: 10, length: 100, name: 'assignees' }) })
  };
}

/** Tasks that wait on this one no longer do once it is finished or dropped: it leaves their `blocked_by`. */
export async function releaseBlocked(store, task) {
  for (const dependent of await store.listDependents(task)) {
    const remaining = (dependent.blocked_by || []).filter((blocker) => blocker.id !== task.external_id);
    await store.updateTask(dependent.id, { blocked_by: remaining });
  }
}
