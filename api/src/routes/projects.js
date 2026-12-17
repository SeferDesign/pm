import { clientSummary } from '../summary.js';
import { weeklyReview } from '../review.js';
import { sourceNames } from '../sync.js';
import { milestoneInput } from '../timeline.js';
import { fail, projectInput, text } from './inputs.js';

export function projectsRoutes({ accountInput, findClient, findProject, store, sync, v1 }) {
  // -------------------------------------------------------------------------------------------------------- projects

  v1.get('/projects', async (req, res) => {
    const client = req.query.client ? await findClient(req.query.client) : null;
    const projects = await store.listProjects({ clientId: client?.id, status: req.query.status || 'active', q: text(req.query.q) });
    // The type of agent last started on each project's tasks ('coding' or 'research', null for none): the one a new task offers first.
    const last = await store.lastAgentTypes();
    res.json(projects.map((project) => ({ ...project, last_agent_type: last.get(project.id) ?? null })));
  });
  v1.post('/projects', async (req, res) => {
    const body = req.body || {};
    const client = await findClient(body.client_id ?? body.client ?? fail(400, 'A project needs a client'));
    const input = { ...projectInput(body, { creating: true }), ...await accountInput(body) };
    if (await store.findProject(client.id, input.slug)) fail(409, `${client.name} already has a project called ${input.slug}`);
    const project = await store.createProject({ ...input, client_id: client.id });
    if (project.github_repos?.length || project.clickup_targets?.length || project.linear_targets?.length || project.jira_targets?.length || project.bitbucket_repos?.length) await sync({ sources: sourceNames, projectIds: [project.id] }).catch(() => {});
    res.status(201).json(project);
  });
  v1.get('/projects/:ref', async (req, res) => {
    const project = await findProject(req.params.ref);
    if (req.query.brief === 'true') return res.json(project);
    const tasks = await store.listTasks({ projectId: project.id, state: req.query.state || 'open' });
    res.json({ ...project, tasks });
  });
  v1.patch('/projects/:ref', async (req, res) => {
    const project = await findProject(req.params.ref);
    const input = { ...projectInput(req.body || {}, { creating: false }), ...await accountInput(req.body || {}) };
    if (input.slug && input.slug !== project.slug && await store.findProject(project.client_id, input.slug)) fail(409, `That client already has a project called ${input.slug}`);
    const updated = await store.updateProject(project.id, input);
    const remoteFields = ['github_repos', 'clickup_targets', 'linear_targets', 'jira_targets', 'bitbucket_repos', 'github_account_id', 'clickup_account_id', 'linear_account_id', 'jira_account_id', 'bitbucket_account_id', 'assigned_only'];
    if (remoteFields.some((field) => input[field] !== undefined)) await sync({ sources: sourceNames }).catch(() => {});
    res.json(updated);
  });
  // pm's own milestones on a project's timeline: a name and a day (`date`, YYYY-MM-DD). The ones a source reports (a GitHub milestone, a Linear
  // cycle's end) are read-only here; they come with the project's `milestones`, each with its `source`.
  v1.post('/projects/:ref/milestones', async (req, res) => {
    const project = await findProject(req.params.ref);
    res.status(201).json(await store.addProjectMilestone(project.id, milestoneInput(req.body || {}, { creating: true })));
  });
  v1.patch('/projects/:ref/milestones/:id', async (req, res) => {
    const project = await findProject(req.params.ref);
    if (!await store.getProjectMilestone(project.id, Number(req.params.id))) fail(404, 'Milestone not found (only the ones set in pm can be changed)');
    res.json(await store.updateProjectMilestone(project.id, Number(req.params.id), milestoneInput(req.body || {}, { creating: false })));
  });
  v1.delete('/projects/:ref/milestones/:id', async (req, res) => {
    const project = await findProject(req.params.ref);
    if (!await store.deleteProjectMilestone(project.id, Number(req.params.id))) fail(404, 'Milestone not found (only the ones set in pm can be removed)');
    res.status(204).end();
  });
  v1.delete('/projects/:ref', async (req, res) => {
    const project = await findProject(req.params.ref);
    await store.deleteProject(project.id);
    res.status(204).end();
  });
  // The client's week as text: done, in progress, coming up. `days` is how far back (and ahead) to look.
  v1.get('/clients/:ref/summary', async (req, res) => {
    const client = await findClient(req.params.ref);
    res.json(await clientSummary(store, client, { days: Math.min(Math.max(Number(req.query.days) || 7, 1), 90) }));
  });
  // Every client's week at once: done, slipped, in progress, coming up. `days` is how far back (and ahead) to look; `today` is the
  // caller's day (YYYY-MM-DD), so "slipped" follows the person's time zone, not the server's.
  v1.get('/review', async (req, res) => {
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.today || '')) ? String(req.query.today) : null;
    res.json(await weeklyReview(store, { days: Math.min(Math.max(Number(req.query.days) || 7, 1), 90), today }));
  });
}
