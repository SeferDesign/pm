import { placeFor } from '../meeting-place.js';
import { gatherEvents } from '../planning/service.js';
import { dayOf } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { readRetainer, readRetainers } from '../retainers.js';
import { clientSummary } from '../summary.js';
import { clientStatuses, sqlTime } from '../db/store.js';
import { sourceNames } from '../sync.js';
import { clientInput, fail, projectInput, text } from './inputs.js';

const onboardingKinds = ['client', 'project'];

export function clientsRoutes({ accountInput, credentialsNow, fetch, findClient, google, makeRepo, oauth, prepareRepo, repoLabel, store, sync, useBiz, v1 }) {
  // --------------------------------------------------------------------------------------------------------- clients

  // `?status=active|paused|done|all` narrows the list; left out, it is every client that is not done (what pickers offer).
  v1.get('/clients', async (req, res) => {
    const status = req.query.status === undefined || req.query.status === '' ? undefined : req.query.status === 'all' || clientStatuses.includes(req.query.status) ? req.query.status : fail(400, `Status must be one of ${clientStatuses.join(', ')}, or all`);
    res.json(await store.listClients({ status }));
  });
  /** No two clients share an abbreviation. */
  async function unusedAbbreviation(abbreviation, clientId = null) {
    if (!abbreviation) return;
    const other = (await store.listClients({ status: 'all' })).find((client) => client.abbreviation === abbreviation && client.id !== clientId);
    if (other) fail(409, `${other.name} is already ${abbreviation}`);
  }
  v1.post('/clients', async (req, res) => {
    const input = clientInput(req.body || {}, { creating: true });
    if (await store.getClient(input.slug)) fail(409, `A client called ${input.slug} already exists`);
    await unusedAbbreviation(input.abbreviation);
    res.status(201).json(await store.createClient(input));
  });
  v1.get('/clients/:ref', async (req, res) => {
    const client = await findClient(req.params.ref);
    // `?brief=true`: the client alone, without its projects and tasks (what a chip in a note shows).
    if (req.query.brief === 'true') return res.json(client);
    const [projects, tasks] = await Promise.all([
      store.listProjects({ clientId: client.id, status: 'all' }),
      store.listTasks({ clientId: client.id, projectId: 'none' })
    ]);
    res.json({ ...client, projects, tasks });
  });
  // How a client's retainer stands this period: the unarchived time logged for the client in Biz (read-only; nothing is written to Biz), as hours
  // used, the share of the retainer, and whether that is ahead of, on or behind how far through the period it is, with where it ends at that
  // pace. `configured` is false until the client has retainer hours; `available` is false, with a `reason`, when Biz cannot say (not tied to a
  // Biz client, Biz not connected, or Biz not answering).
  /** What a retainer is read with: the connected Biz accounts, the day it is in the person's time zone and the weekdays that count. */
  async function retainerContext(req) {
    await useBiz();
    const [credentials, settings] = await Promise.all([credentialsNow(), loadPlanning(store, req.authUserId ?? null)]);
    return { credentials, oauth, fetch, today: dayOf(Date.now(), planningZone(settings)), workdays: settings.workdays.length ? settings.workdays : [1, 2, 3, 4, 5] };
  }
  v1.get('/clients/:ref/retainer', async (req, res) => {
    const client = await findClient(req.params.ref);
    res.json(await readRetainer(client, await retainerContext(req)));
  });
  // The client's week as text: done, in progress, waiting, coming up, and one line on the retainer's hours when Biz can be read. `days` is
  // how far back (and ahead) to look.
  v1.get('/clients/:ref/summary', async (req, res) => {
    const client = await findClient(req.params.ref);
    const retainer = client.retainer_hours ? await retainerContext(req).then((context) => readRetainer(client, context)).catch(() => null) : null;
    res.json(await clientSummary(store, client, { days: Math.min(Math.max(Number(req.query.days) || 7, 1), 90), retainer }));
  });
  // The client's next meeting in the coming two weeks, from the calendars that count: { next_meeting: { title, start, url } | null }.
  v1.get('/clients/:ref/next', async (req, res) => {
    const client = await findClient(req.params.ref);
    const now = Date.now();
    const [clients, projects, credentials] = await Promise.all([store.listClients(), store.listProjects({ status: 'all' }), credentialsNow()]);
    const { events } = await gatherEvents({ store, credentials, fetch, google, userId: req.authUserId ?? null }, { from: now, to: now + 14 * 86_400_000, staleOk: true }).catch(() => ({ events: [] }));
    const next = events.find((event) => !event.all_day && !event.declined && !event.pm && event.end > now && placeFor(event, clients, projects)?.client === client.slug);
    res.json({ next_meeting: next ? { title: next.title, start: new Date(next.start).toISOString(), url: next.video?.url ?? null } : null });
  });
  // An update went to the client just now (their weekly summary was copied): the client's page says when that last was.
  v1.post('/clients/:ref/update-sent', async (req, res) => {
    const client = await findClient(req.params.ref);
    res.json(await store.updateClient(client.id, { update_sent_at: sqlTime(new Date()) }));
  });
  // Every client's retainer at once, behind pace first, each with the `warning` worth a notification (`overrun` or `under`). Clients without
  // a retainer are not listed; one Biz cannot say anything about is, last, with its `reason`.
  v1.get('/retainers', async (req, res) => {
    const clients = await store.listClients();
    res.json({ items: await readRetainers(clients, await retainerContext(req)) });
  });
  v1.patch('/clients/:ref', async (req, res) => {
    const client = await findClient(req.params.ref);
    const input = clientInput(req.body || {}, { creating: false });
    if (input.slug && input.slug !== client.slug && await store.getClient(input.slug)) fail(409, `A client called ${input.slug} already exists`);
    await unusedAbbreviation(input.abbreviation, client.id);
    if (input.biz_client_id) {
      const other = await store.getClientByBizId(input.biz_client_id);
      if (other && other.id !== client.id) fail(409, `That Biz client is already tied to ${other.name}`);
    }
    res.json(await store.updateClient(client.id, input));
  });
  /**
   * Checks a request to make a GitHub repository, before anything is made: the name, and that an account is connected to make it
   * with (`account`, an id or login, picks one; otherwise each connected account is tried). Returns what makeRepo needs.
   */
  /** Makes the repository `prepareRepo` checked. Returns { full_name, url, private, ..., accountId }. */
  // Onboards a client or a project in one go, by `kind`. Everything is made in pm; no source is written to except GitHub, for the repository.
  // 'client' (the default): { name, project_name?, new_github_repo? }: the client, and when project_name is given its first project (it keeps
  // its tasks in pm until a source is added in its settings).
  // 'project': { client, project_name, new_github_repo? }: a project for a client that already exists.
  // Either kind can also take `new_github_repo` { name?, owner?, private?, description?, account? }: an empty GitHub repository (private
  // unless private is false; named like the project when name is left out) made for the project, which then follows it.
  v1.post('/onboarding', async (req, res) => {
    const body = req.body || {};
    const kind = body.kind === undefined ? 'client' : onboardingKinds.includes(body.kind) ? body.kind : fail(400, `Kind must be one of ${onboardingKinds.join(', ')}`);
    const existing = kind === 'project' ? await findClient(body.client ?? body.client_id ?? fail(400, 'Choose the client the project is for')) : null;
    const clientFields = existing ? null : clientInput({ name: body.name, ...(body.color && { color: body.color }) }, { creating: true });
    const projectName = text(kind === 'project' ? body.project_name ?? body.name : body.project_name);
    // The first project can follow work that is already somewhere (as POST /projects takes it), so tasks arrive right away.
    const sourceFields = ['github_repos', 'clickup_targets', 'linear_targets'];
    const given = Object.fromEntries(sourceFields.filter((name) => body[name]?.length).map((name) => [name, body[name]]));
    const accounts = Object.fromEntries(['github', 'clickup', 'linear'].flatMap((name) => [`${name}_account_id`, `${name}_account`]).filter((name) => body[name] !== undefined).map((name) => [name, body[name]]));
    const linked = Object.keys(given).length > 0;
    if (linked && !projectName) fail(400, 'A source is linked to the first project: give the project a name too');
    if (given.github_repos && body.new_github_repo) fail(400, 'Link a repository or make a new one, not both');
    const projectFields = projectName ? { ...projectInput({ name: projectName, ...given }, { creating: true }), ...(linked && await accountInput(accounts)) } : kind === 'project' ? fail(400, 'A project needs a name') : null;
    if (clientFields && await store.getClient(clientFields.slug)) fail(409, `A client called ${clientFields.slug} already exists`);
    if (existing && await store.findProject(existing.id, projectFields.slug)) fail(409, `${existing.name} already has a project called ${projectFields.slug}`);
    if (body.new_github_repo && !projectFields) fail(400, 'A repository is made for the first project: give the project a name too');
    const repoPlan = body.new_github_repo ? await prepareRepo(body.new_github_repo, { fallbackName: projectFields.slug }) : null;
    const repo = repoPlan ? await makeRepo(repoPlan) : null;
    let client = existing;
    let project = null;
    try {
      client = existing || await store.createClient(clientFields);
      if (projectFields) {
        project = await store.createProject({
          ...projectFields, client_id: client.id,
          ...(repo && { github_repos: [repo.full_name], ...(repo.accountId && { github_account_id: repo.accountId }) })
        });
      }
    } catch (error) {
      if (!repo) throw error;
      fail(500, `${error.message} (${repo.url} was made; add the repository to the project in its settings)`);
    }
    if (repo) await sync({ sources: ['github'] }).catch(() => {});
    if (project && linked) await sync({ sources: sourceNames, projectIds: [project.id] }).catch(() => {});
    res.status(201).json({
      client, project, github: repo && { repo },
      message: `Added ${existing ? `${project.name} to ${client.name}` : `${client.name}${project ? ` with ${project.name}` : ''}`}${repo ? `; at GitHub made ${repoLabel(repo)}` : ''}`
    });
  });
}
