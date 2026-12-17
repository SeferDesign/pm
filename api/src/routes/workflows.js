import { destinationsFor } from '../create.js';
import { linearProjectInInitiative } from '../onboarding.js';
import { dayOf as dayIn } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { scopeLimit, scopeRequest, readScope } from '../scope.js';
import { milestoneInput } from '../timeline.js';
import { fail, projectInput, text } from './inputs.js';

const placeKinds = ['linear', 'github', 'same_as'];

// Workflows that start from text and end in new work. (The Meeting workflow is with the notes, in routes/notes.js.)
export function workflowsRoutes({ agentStatus, credentialsNow, fetch, findClient, findProject, makeRepo, prepareRepo, repoLabel, store, sync, v1 }) {
  // ------------------------------------------------------------------------------------------------------ Scope a project
  //
  // 1. POST /workflows/scope { text | note_id, client?, project? }: asks AI (run by `pm agent`) to propose a project; 202 { id, status }.
  //    `project` is an existing project to add to (it brings its client, its open tasks and milestones as context); `client` alone is context.
  // 2. GET /workflows/scope/:launch: { status, proposal, ... } once it is done. Nothing is created by either.
  // 3. POST /workflows/scope/project, only when the person confirms: makes (or finds) the project and its milestones, and says where its tasks
  //    can go. The tasks are then made one by one with POST /tasks, which can be repeated for the ones that failed.

  v1.post('/workflows/scope', async (req, res) => {
    const body = req.body || {};
    let passage;
    if (body.note_id !== undefined && body.note_id !== null && body.note_id !== '') {
      const note = await store.getPmNote(body.note_id);
      if (!note || note.deleted) fail(404, 'Note not found');
      passage = String(note.content ?? '').trim();
    } else {
      passage = String(body.text ?? '').trim();
    }
    if (!passage) fail(400, 'There is nothing to scope: paste a brief, an email or a call transcript, or choose a note');
    if (passage.length > scopeLimit) fail(400, 'Use less text: up to 100,000 characters (about an hour of a call)');
    if (!(await agentStatus()).online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const project = body.project ? await findProject(body.project) : null;
    const client = project ? await store.getClient(project.client_id) : body.client ? await findClient(body.client) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const today = dayIn(Date.now(), planningZone(planning));
    const open = project ? await store.listTasks({ projectId: project.id, state: 'open', limit: 100 }) : [];
    const request = scopeRequest({
      text: passage, today, client, project, model: planning.claude_model || null,
      openTitles: open.map((task) => task.title), milestones: project?.milestones || []
    });
    const launch = await store.createLaunch({ projectId: project?.id ?? null, action: 'ai', title: 'Scope a project', options: { purpose: 'scope-project', today, client_id: client?.id ?? null, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });

  v1.get('/workflows/scope/:launch', async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'scope-project') fail(404, 'Proposal not found');
    res.json({
      id: launch.id, status: launch.status, project_id: launch.project_id ?? null, client_id: launch.options.client_id ?? null,
      proposal: launch.status === 'done' ? readScope(launch.output, { today: launch.options.today }) : null,
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'pm agent did not pick this up. Is it running?' : null
    });
  });

  /** Where tasks of `source` (a project of the same client) already go: what is copied to a new project that goes to the same place. */
  const sharedPlace = (source) => ({
    github_repos: source.github_repos || [], clickup_targets: source.clickup_targets || [], linear_targets: source.linear_targets || [],
    ...(source.github_account_id && { github_account_id: source.github_account_id }),
    ...(source.clickup_account_id && { clickup_account_id: source.clickup_account_id }),
    ...(source.linear_account_id && { linear_account_id: source.linear_account_id })
  });

  // Makes (or finds) the project, then its milestones. Body: { client, project } to add to an existing project, or { client, new: { name,
  // description?, target_date?, place } } for a new one, with the milestones as [{ name, date }]. `place` says where the new project's tasks
  // live: { kind: 'linear', team, account? } (a project made in the client's Linear initiative), { kind: 'github', repo?: { name?, owner?,
  // private?, description?, account? } } (a new repository, private unless said otherwise) or { kind: 'same_as', project } (what another of
  // the client's projects follows). Repeating it after a failure picks up where it stopped: a project with that name is used rather than a second
  // one made (nor a second repository), and a milestone already there is skipped. Returns { project, destinations, problems, milestones, message }.
  v1.post('/workflows/scope/project', async (req, res) => {
    const body = req.body || {};
    const existing = body.project !== undefined && body.project !== null && body.project !== '' ? await findProject(body.project) : null;
    const client = existing ? await store.getClient(existing.client_id) : await findClient(body.client ?? fail(400, 'Choose the client the project is for'));
    if (existing && body.client && String(body.client) !== client.slug && Number(body.client) !== client.id) fail(400, `${existing.name} is not one of ${client.name}'s projects`);
    const input = existing ? null : body.new && typeof body.new === 'object' ? body.new : fail(400, 'Choose a project to add to, or give the new one a name');
    const marks = (Array.isArray(body.milestones) ? body.milestones : []).map((item) => milestoneInput(item || {}, { creating: true }));
    if (marks.length > 50) fail(400, 'Keep it to 50 milestones');
    let project = existing;
    let reused = Boolean(existing);
    const made = [];
    if (!existing) {
      const fields = projectInput({ name: input.name, description: input.description, target_date: input.target_date }, { creating: true });
      if (!fields.name) fail(400, 'A project needs a name');
      project = await store.findProject(client.id, fields.slug);
      reused = Boolean(project);
      if (project) project = await store.getProject(project.id);
      else {
        const place = input.place || fail(400, 'Choose where the new project\'s tasks live');
        if (!placeKinds.includes(place.kind)) fail(400, `Where the tasks live must be one of ${placeKinds.join(', ')}`);
        // What is checked here fails before anything is made at a source.
        const sibling = place.kind === 'same_as' ? await findProject(place.project ?? fail(400, 'Choose the project whose place to use')) : null;
        if (sibling && sibling.client_id !== client.id) fail(400, `${sibling.name} is not one of ${client.name}'s projects`);
        if (sibling && !sibling.github_repos?.length && !sibling.clickup_targets?.length && !sibling.linear_targets?.length) fail(409, `${sibling.name} has no GitHub repository, ClickUp list or Linear team to make tasks in`);
        const initiative = place.kind === 'linear' ? client.linear_initiative?.id ? client.linear_initiative : fail(409, `${client.name} is not tied to a Linear initiative. Tie it on the client's page, or choose another place`) : null;
        const teamKey = place.kind === 'linear' ? text(place.team) || fail(400, 'Choose the Linear team the project belongs to') : null;
        const repoPlan = place.kind === 'github' ? await prepareRepo(place.repo || {}, { fallbackName: fields.slug }) : null;
        const linear = initiative ? await linearProjectInInitiative({ initiative, projectName: fields.name, teamKey, account: place.account ?? place.linear_account }, { credentialsNow, fetch, store }) : null;
        const linearMade = linear && `the Linear project ${linear.project.url || linear.project.name} was made`;
        const repo = repoPlan ? await makeRepo(repoPlan) : null;
        try {
          project = await store.createProject({
            ...fields, client_id: client.id,
            ...(sibling && sharedPlace(sibling)),
            ...(linear && { linear_targets: [{ kind: 'project', id: linear.project.slugId, name: linear.project.name, url: linear.project.url }], linear_account_id: linear.accountId }),
            ...(repo && { github_repos: [repo.full_name], ...(repo.accountId && { github_account_id: repo.accountId }) })
          });
        } catch (error) {
          const where = linearMade || (repo && `${repoLabel(repo)} was made`);
          fail(500, `${error.message}${where ? ` (${where}; run this again to use it)` : ''}`);
        }
        const sources = [project.linear_targets?.length && 'linear', project.github_repos?.length && 'github', project.clickup_targets?.length && 'clickup'].filter(Boolean);
        if (sources.length) await sync({ sources, projectIds: [project.id] }).catch(() => {});
      }
    }
    const have = new Set((project.milestones || []).filter((mark) => mark.source === 'pm').map((mark) => `${mark.name.toLowerCase()}|${mark.date}`));
    for (const mark of marks) {
      if (have.has(`${mark.name.toLowerCase()}|${mark.due_date}`)) continue;
      made.push(await store.addProjectMilestone(project.id, mark));
      have.add(`${mark.name.toLowerCase()}|${mark.due_date}`);
    }
    const credentials = await credentialsNow();
    const found = await destinationsFor(project, credentials, { fetch });
    res.status(existing || reused ? 200 : 201).json({
      project: await store.getProject(project.id), ...found, milestones: made, reused,
      message: `${reused ? 'Using' : 'Made'} ${project.name} for ${client.name}${made.length ? ` with ${made.length} milestone${made.length === 1 ? '' : 's'}` : ''}`
    });
  });
}
