import { createInLinear, createProjectInLinear, managements, onboardingKinds } from '../onboarding.js';
import { listLinearInitiatives } from '../directory.js';
import { readWithCredentials } from '../accounts.js';
import { dayOf } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { readRetainer, readRetainers } from '../retainers.js';
import { clientSummary } from '../summary.js';
import { clientStatuses } from '../db/store.js';
import { clientInput, fail, projectInput, text } from './inputs.js';

export function clientsRoutes({ credentialsNow, fetch, findClient, makeRepo, oauth, prepareRepo, repoLabel, store, sync, useBiz, v1 }) {
  // --------------------------------------------------------------------------------------------------------- clients

  // `?status=active|paused|done|all` narrows the list; left out, it is every client that is not done (what pickers offer).
  v1.get('/clients', async (req, res) => {
    const status = req.query.status === undefined || req.query.status === '' ? undefined : req.query.status === 'all' || clientStatuses.includes(req.query.status) ? req.query.status : fail(400, `Status must be one of ${clientStatuses.join(', ')}, or all`);
    res.json(await store.listClients({ status }));
  });
  /** A Linear initiative picked without its color (the CLI, the Mac and iPhone apps) gets Linear's, so the client can follow it. Best effort. */
  async function withInitiativeColor(input) {
    const tie = input.linear_initiative;
    if (!tie || tie.color) return input;
    const credentials = await credentialsNow().catch(() => null);
    const { initiatives } = credentials?.linear.length ? await listLinearInitiatives(credentials.linear, { fetch }).catch(() => ({ initiatives: [] })) : { initiatives: [] };
    const color = initiatives.find((initiative) => initiative.id === tie.id)?.color;
    return color ? { ...input, linear_initiative: { ...tie, color } } : input;
  }
  v1.post('/clients', async (req, res) => {
    const input = await withInitiativeColor(clientInput(req.body || {}, { creating: true }));
    if (await store.getClient(input.slug)) fail(409, `A client called ${input.slug} already exists`);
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
  // Every client's retainer at once, behind pace first, each with the `warning` worth a notification (`overrun` or `under`). Clients without
  // a retainer are not listed; one Biz cannot say anything about is, last, with its `reason`.
  v1.get('/retainers', async (req, res) => {
    const clients = await store.listClients();
    res.json({ items: await readRetainers(clients, await retainerContext(req)) });
  });
  v1.patch('/clients/:ref', async (req, res) => {
    const client = await findClient(req.params.ref);
    const input = await withInitiativeColor(clientInput(req.body || {}, { creating: false }));
    if (input.slug && input.slug !== client.slug && await store.getClient(input.slug)) fail(409, `A client called ${input.slug} already exists`);
    if (input.biz_client_id) {
      const other = await store.getClientByBizId(input.biz_client_id);
      if (other && other.id !== client.id) fail(409, `That Biz client is already tied to ${other.name}`);
    }
    res.json(await store.updateClient(client.id, input));
  });
  /** Picks the connected Linear accounts to try, all of them or the one asked for (`linear_account`). */
  async function linearCandidates(body, only = null) {
    const wanted = body.linear_account ?? body.linear_account_id;
    const account = wanted !== undefined && wanted !== null && wanted !== '' ? await store.findAccount('linear', wanted) || fail(400, `No connected Linear account ${wanted}`) : null;
    const candidates = (await credentialsNow()).linear.filter((credential) => (!account || credential.accountId === account.id) && (only === null || credential.accountId === only));
    return { account, candidates };
  }
  /**
   * Checks a request to make a GitHub repository, before anything is made: the name, and that an account is connected to make it
   * with (`account`, an id or login, picks one; otherwise each connected account is tried). Returns what makeRepo needs.
   */
  /** Makes the repository `prepareRepo` checked. Returns { full_name, url, private, ..., accountId }. */
  async function onboardProject(body, res) {
    const client = await findClient(body.client ?? body.client_id ?? fail(400, 'Choose the client the project is for'));
    const initiative = client.linear_initiative?.id ? client.linear_initiative : fail(409, `${client.name} is not tied to a Linear initiative. Tie it on the client's page, or onboard the project as part of a client`);
    const projectName = text(body.project_name ?? body.name) || fail(400, 'A project needs a name');
    const projectFields = projectInput({ name: projectName }, { creating: true });
    if (await store.findProject(client.id, projectFields.slug)) fail(409, `${client.name} already has a project called ${projectFields.slug}`);
    const teamKey = text(body.linear_team) || fail(400, 'Choose the Linear team the project belongs to');
    const repoPlan = body.new_github_repo ? await prepareRepo(body.new_github_repo, { fallbackName: projectFields.slug }) : null;
    // The initiative lives in one account: make the project there, not in another one the team key might also fit.
    const credentials = await credentialsNow();
    if (!credentials.linear.length) fail(409, 'Connect a Linear account under Accounts first: the project is made in Linear');
    const known = (await listLinearInitiatives(credentials.linear, { fetch }).catch(() => ({ initiatives: [] }))).initiatives.find((item) => item.id === initiative.id);
    const { candidates } = await linearCandidates(body, known?.account_id ?? null);
    if (!candidates.length) fail(409, known ? `Connect the Linear account that has ${initiative.name || 'the initiative'} again under Accounts` : `Linear does not show the initiative ${initiative.name || initiative.id}: has it been deleted, or is its account disconnected?`);
    const linear = await readWithCredentials(candidates, async (token, credential) => ({ ...await createProjectInLinear({ initiativeId: initiative.id, projectName, teamKey }, { token, fetch }), accountId: credential.accountId }),
      { what: 'Linear' }).catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
    const linearMade = `the Linear project ${linear.project.url || linear.project.name} was made`;
    const repo = repoPlan ? await makeRepo(repoPlan).catch((error) => fail(error.status, `${error.message} (${linearMade}; run this again to use it)`)) : null;
    let project;
    try {
      project = await store.createProject({
        ...projectFields, client_id: client.id,
        linear_targets: [{ kind: 'project', id: linear.project.slugId, name: linear.project.name, url: linear.project.url }], linear_account_id: linear.accountId,
        ...(repo && { github_repos: [repo.full_name], ...(repo.accountId && { github_account_id: repo.accountId }) })
      });
    } catch (error) {
      fail(500, `${error.message} (${linearMade}${repo ? ` and so was ${repo.url}` : ''}; run this again to use ${repo ? 'the project, and add the repository in its settings' : 'it'})`);
    }
    await sync({ sources: repo ? ['linear', 'github'] : ['linear'] }).catch(() => {});
    res.status(201).json({
      client, project, linear: { initiative: linear.initiative, project: linear.project, reused: linear.reused }, github: repo && { repo },
      message: `Added ${project.name} to ${client.name}; at Linear ${linear.reused.includes('project') ? 'found' : 'made'} project ${linear.project.name} in ${linear.initiative.name}${repo ? `; at GitHub made ${repoLabel(repo)}` : ''}`
    });
  }
  // Onboards a client or a project in one go, by `kind`.
  // 'client' (the default): { name, management: 'internal' | 'external', project_name?, linear_team?, linear_account? }.
  // Internal work is managed in Linear, so the client's initiative (and the project, in the team linear_team, inside it) is
  // made there first and the pm client and project are tied to them. External work only makes the pm client and project.
  // 'project': { client, project_name, linear_team, linear_account? }. The client has to be tied to a Linear initiative; the
  // project is made in Linear, in the team linear_team and inside that initiative, and the pm project follows it.
  // Either kind can also take `new_github_repo` { name?, owner?, private?, description?, account? }: an empty GitHub repository (private
  // unless private is false; named like the project when name is left out) made for the project, which then follows it.
  v1.post('/onboarding', async (req, res) => {
    const body = req.body || {};
    const kind = body.kind === undefined ? 'client' : onboardingKinds.includes(body.kind) ? body.kind : fail(400, `Kind must be one of ${onboardingKinds.join(', ')}`);
    if (kind === 'project') return onboardProject(body, res);
    const management = managements.includes(body.management) ? body.management : fail(400, `Management must be one of ${managements.join(', ')}`);
    const clientFields = clientInput({ name: body.name }, { creating: true });
    const projectName = text(body.project_name);
    const projectFields = projectName ? projectInput({ name: projectName }, { creating: true }) : null;
    if (await store.getClient(clientFields.slug)) fail(409, `A client called ${clientFields.slug} already exists`);
    if (body.new_github_repo && !projectFields) fail(400, 'A repository is made for the first project: give the project a name too');
    const repoPlan = body.new_github_repo ? await prepareRepo(body.new_github_repo, { fallbackName: projectFields.slug }) : null;
    let linear = null;
    let account = null;
    if (management === 'internal') {
      const teamKey = projectName ? text(body.linear_team) || fail(400, 'Choose the Linear team the project belongs to') : null;
      const wanted = body.linear_account ?? body.linear_account_id;
      if (wanted !== undefined && wanted !== null && wanted !== '') account = await store.findAccount('linear', wanted) || fail(400, `No connected Linear account ${wanted}`);
      const candidates = (await credentialsNow()).linear.filter((credential) => !account || credential.accountId === account.id);
      if (!candidates.length) fail(409, 'Connect a Linear account under Accounts first: internal work is managed in Linear');
      linear = await readWithCredentials(candidates, async (token, credential) => ({ ...await createInLinear({ name: clientFields.name, projectName, teamKey }, { token, fetch }), accountId: credential.accountId }),
        { what: 'Linear' }).catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
    }
    // Whatever was made at Linear or GitHub already exists if a later step fails, so say where, rather than leave it unmentioned.
    const madeSoFar = (repo) => [linear && `the Linear initiative ${linear.initiative.url || linear.initiative.name}`, repo && repo.url].filter(Boolean).join(' and ');
    const repo = repoPlan ? await makeRepo(repoPlan).catch((error) => fail(error.status, linear ? `${error.message} (${madeSoFar(null)} was made; run this again to use it)` : error.message)) : null;
    let client;
    let project = null;
    try {
      client = await store.createClient({ ...clientFields, ...(linear && { linear_initiative: linear.initiative }) });
      if (projectFields) {
        project = await store.createProject({
          ...projectFields, client_id: client.id,
          ...(linear?.project && { linear_targets: [{ kind: 'project', id: linear.project.slugId, name: linear.project.name, url: linear.project.url }], linear_account_id: linear.accountId }),
          ...(repo && { github_repos: [repo.full_name], ...(repo.accountId && { github_account_id: repo.accountId }) })
        });
      }
    } catch (error) {
      if (!linear && !repo) throw error;
      fail(500, `${error.message} (${madeSoFar(repo)} ${linear && repo ? 'were' : 'was'} made${repo ? '; add the repository to the project in its settings' : '; run this again to use it'})`);
    }
    const synced = [project?.linear_targets?.length && 'linear', repo && 'github'].filter(Boolean);
    if (synced.length) await sync({ sources: synced }).catch(() => {});
    const made = (reused, name, kind) => `${reused.includes(kind) ? 'found' : 'made'} ${kind} ${name}`;
    const parts = linear ? [made(linear.reused, linear.initiative.name, 'initiative'), ...(linear.project ? [made(linear.reused, linear.project.name, 'project')] : [])] : [];
    res.status(201).json({
      client, project, linear: linear && { initiative: linear.initiative, project: linear.project, reused: linear.reused }, github: repo && { repo },
      message: `Added ${client.name}${project ? ` with ${project.name}` : ''}${parts.length ? `; at Linear ${parts.join(' and ')}` : ''}${repo ? `; at GitHub made ${repoLabel(repo)}` : ''}`
    });
  });
}
