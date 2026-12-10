// Onboarding a client: when the work is managed in Linear ("internal"), make the client's initiative there, and a
// project in it when one is asked for. The pm client and project are made by the route, tied to what this returns.
import { linearColor, linearQuery } from './sources/linear.js';

export const managements = ['internal', 'external'];

const initiativeFields = 'id name url status color';
const projectFields = 'id slugId name url';

// Accounts connected before pm could write only granted "read".
const writeError = (what) => (error) => {
  if (error.status === 403) throw Object.assign(new Error(`${what}: this Linear account only allows reading. Connect it again under Accounts to allow changes`), { status: 403 });
  throw error;
};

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
  let team = null;
  if (projectName) {
    const found = await linearQuery('query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id key name } } }', { key: teamKey }, options);
    team = found.teams.nodes[0] || null;
    if (!team) throw Object.assign(new Error(`${what}: team ${teamKey} not found`), { status: 404 });
  }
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
    project = (initiative.projects?.nodes || []).find((item) => item.name.toLowerCase() === projectName.toLowerCase()) || null;
    if (project) {
      reused.push('project');
    } else {
      const made = await linearQuery(`mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { success project { ${projectFields} } } }`,
        { input: { name: projectName, teamIds: [team.id] } }, options).catch(writeError(what));
      if (!made.projectCreate?.success || !made.projectCreate.project) throw new Error(`${what}: Linear did not make the project`);
      project = made.projectCreate.project;
      const added = await linearQuery('mutation($input: InitiativeToProjectCreateInput!) { initiativeToProjectCreate(input: $input) { success } }',
        { input: { initiativeId: initiative.id, projectId: project.id } }, options).catch(writeError(what));
      if (!added.initiativeToProjectCreate?.success) throw new Error(`${what}: made the project ${project.url} but Linear would not add it to the initiative ${initiative.url}`);
    }
  }
  return { initiative: { id: initiative.id, name: initiative.name, url: initiative.url || null, ...(linearColor(initiative.color) && { color: linearColor(initiative.color) }) }, project, reused };
}
