// Onboarding: a client managed in Linear ("internal") gets its initiative there, and a project in it when one is asked
// for; a project for a client already tied to an initiative gets a project in that initiative. The pm client and project
// are made by the route, tied to what this returns.
import { linearColor, linearQuery } from './sources/linear.js';
import { listLinearInitiatives } from './directory.js';
import { readWithCredentials } from './accounts.js';
import { fail } from './http-error.js';

export const managements = ['internal', 'external'];
export const onboardingKinds = ['client', 'project'];

const initiativeFields = 'id name url status color';
const projectFields = 'id slugId name url';

// Accounts connected before pm could write only granted "read".
const writeError = (what) => (error) => {
  if (error.status === 403) throw Object.assign(new Error(`${what}: this Linear account only allows reading. Connect it again under Accounts to allow changes`), { status: 403 });
  throw error;
};

const findTeam = async (teamKey, options) => {
  const found = await linearQuery('query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id key name } } }', { key: teamKey }, options);
  const team = found.teams.nodes[0] || null;
  if (!team) throw Object.assign(new Error(`${options.what}: team ${teamKey} not found`), { status: 404 });
  return team;
};

/** The project called `name` in the initiative (case aside), or a new one in `team`, added to the initiative. Returns { project, reused }. */
async function ensureProject(initiative, name, team, options) {
  const have = (initiative.projects?.nodes || []).find((item) => item.name.toLowerCase() === name.toLowerCase());
  if (have) return { project: have, reused: true };
  const what = options.what;
  const made = await linearQuery(`mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { success project { ${projectFields} } } }`,
    { input: { name, teamIds: [team.id] } }, options).catch(writeError(what));
  if (!made.projectCreate?.success || !made.projectCreate.project) throw new Error(`${what}: Linear did not make the project`);
  const project = made.projectCreate.project;
  const added = await linearQuery('mutation($input: InitiativeToProjectCreateInput!) { initiativeToProjectCreate(input: $input) { success } }',
    { input: { initiativeId: initiative.id, projectId: project.id } }, options).catch(writeError(what));
  if (!added.initiativeToProjectCreate?.success) throw new Error(`${what}: made the project ${project.url} but Linear would not add it to the initiative ${initiative.url}`);
  return { project, reused: false };
}

/**
 * Makes (or finds) the Linear initiative called `name`, and when `projectName` is given a project of that name in the
 * team `teamKey`, added to the initiative. An unfinished initiative that already has the name is used rather than a
 * second one made, and so is a project of that name already in it, so running this again after a failure picks up where
 * it stopped. The team is looked up first: a wrong key fails before anything is made.
 * Returns { initiative, project, reused } where reused lists "initiative" and / or "project" that already existed.
 */
export async function createInLinear({ name, projectName = null, teamKey = null }, { token, fetch = globalThis.fetch }) {
  const what = 'Linear';
  const options = { token, fetch, what };
  const team = projectName ? await findTeam(teamKey, options) : null;
  const reused = [];
  const existing = await linearQuery(`query($name: String!) {
      initiatives(first: 10, filter: { name: { eqIgnoreCase: $name } }) { nodes { ${initiativeFields} projects(first: 100) { nodes { ${projectFields} } } } }
    }`, { name }, options);
  let initiative = existing.initiatives.nodes.find((item) => item.status !== 'Completed') || null;
  if (initiative) {
    reused.push('initiative');
  } else {
    const made = await linearQuery(`mutation($input: InitiativeCreateInput!) { initiativeCreate(input: $input) { success initiative { ${initiativeFields} } } }`,
      { input: { name } }, options).catch(writeError(what));
    if (!made.initiativeCreate?.success || !made.initiativeCreate.initiative) throw new Error(`${what}: Linear did not make the initiative`);
    initiative = made.initiativeCreate.initiative;
  }
  let project = null;
  if (projectName) {
    const ensured = await ensureProject(initiative, projectName, team, options);
    project = ensured.project;
    if (ensured.reused) reused.push('project');
  }
  return { initiative: initiativeOf(initiative), project, reused };
}

/**
 * Makes (or finds) the project `projectName` in the team `teamKey`, inside the existing initiative `initiativeId`. A project
 * of that name already in the initiative is used rather than a second one made. Fails, before making anything, when the
 * initiative is not in this account or the team does not exist.
 * Returns { initiative, project, reused } where reused is ["project"] when it already existed.
 */
export async function createProjectInLinear({ initiativeId, projectName, teamKey }, { token, fetch = globalThis.fetch }) {
  const options = { token, fetch, what: 'Linear' };
  const team = await findTeam(teamKey, options);
  const found = await linearQuery(`query($id: String!) { initiative(id: $id) { ${initiativeFields} projects(first: 100) { nodes { ${projectFields} } } } }`, { id: initiativeId }, options);
  const initiative = found.initiative || null;
  if (!initiative) throw Object.assign(new Error('Linear: that initiative was not found'), { status: 404 });
  const { project, reused } = await ensureProject(initiative, projectName, team, options);
  return { initiative: initiativeOf(initiative), project, reused: reused ? ['project'] : [] };
}

const initiativeOf = (initiative) => ({ id: initiative.id, name: initiative.name, url: initiative.url || null, ...(linearColor(initiative.color) && { color: linearColor(initiative.color) }) });

/**
 * Makes (or finds) the Linear project `projectName` in the team `teamKey`, inside the client's `initiative`, with the Linear account that has the
 * initiative (it lives in one account, so not another that the team key might also fit); `account` (an id or login) narrows it further. Fails, before
 * making anything, when no account can. Returns { initiative, project, reused, accountId }.
 */
export async function linearProjectInInitiative({ initiative, projectName, teamKey, account: wanted = null }, { credentialsNow, fetch, store }) {
  const credentials = await credentialsNow();
  if (!credentials.linear.length) fail(409, 'Connect a Linear account under Accounts first: the project is made in Linear');
  const known = (await listLinearInitiatives(credentials.linear, { fetch }).catch(() => ({ initiatives: [] }))).initiatives.find((item) => item.id === initiative.id);
  const only = known?.account_id ?? null;
  const account = wanted !== undefined && wanted !== null && wanted !== '' ? await store.findAccount('linear', wanted) || fail(400, `No connected Linear account ${wanted}`) : null;
  const candidates = credentials.linear.filter((credential) => (!account || credential.accountId === account.id) && (only === null || credential.accountId === only));
  if (!candidates.length) fail(409, known ? `Connect the Linear account that has ${initiative.name || 'the initiative'} again under Accounts` : `Linear does not show the initiative ${initiative.name || initiative.id}: has it been deleted, or is its account disconnected?`);
  return readWithCredentials(candidates, async (token, credential) => ({ ...await createProjectInLinear({ initiativeId: initiative.id, projectName, teamKey }, { token, fetch }), accountId: credential.accountId }),
    { what: 'Linear' }).catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
}
