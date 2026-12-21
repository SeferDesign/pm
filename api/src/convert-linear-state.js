// After a project's Linear tasks are in pm (convert-linear.js): tell Linear. Each converted issue is moved to a state named "Moved to pm" in its
// team, so nobody works it there by mistake and Linear itself says where it went. The state is made once per team when it is missing (a
// "canceled" kind of state: it needs a workspace admin; when the account cannot, the answer says so and what to make by hand). This is the one
// part of the conversion that changes Linear, so it runs only after the conversion is saved, never blocks or undoes it, keeps each issue's
// state from before (undo puts it back), and is done a few issues at a time so a failure only costs the issues it touched.
// SOURCES_READ_ONLY (and the demo data) stop it at the one guard on `fetch`, each issue then listed as not moved.
import { credentialsFor, readWithCredentials } from './accounts.js';
import { linearQuery } from './sources/linear.js';

export const movedStateName = 'Moved to pm';

const issueQuery = 'query($id: String!) { issue(id: $id) { id identifier state { id name type } team { id key } } }';
const stateQuery = 'query($team: ID!, $name: String!) { workflowStates(filter: { team: { id: { eq: $team } }, name: { eq: $name } }) { nodes { id name type } } }';
const createState = 'mutation($input: WorkflowStateCreateInput!) { workflowStateCreate(input: $input) { success workflowState { id name type } } }';
const moveIssue = 'mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }';
const commentOn = 'mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }';
const closedTypes = new Set(['completed', 'canceled']);

/** Runs a Linear call with the project's accounts in turn (as every read and write at Linear does). */
const withLinear = (project, credentials, what, run) => readWithCredentials(credentialsFor(project, 'linear', credentials), run, { what });

/** The team's "Moved to pm" state: found, or made. Throws with what to do by hand when it cannot be made. */
async function stateFor(team, { project, credentials, fetch, states }) {
  if (states.has(team.id)) {
    const known = states.get(team.id);
    if (known.error) throw new Error(known.error);
    return known;
  }
  try {
    const state = await withLinear(project, credentials, `Linear ${team.key}`, async (token) => {
      const found = (await linearQuery(stateQuery, { team: team.id, name: movedStateName }, { token, fetch })).workflowStates?.nodes?.[0];
      if (found) return found;
      const made = await linearQuery(createState, { input: { teamId: team.id, name: movedStateName, type: 'canceled', color: '#95a2b3' } }, { token, fetch });
      if (!made.workflowStateCreate?.success) throw new Error('Linear did not make the state');
      return made.workflowStateCreate.workflowState;
    });
    states.set(team.id, state);
    return state;
  } catch (error) {
    const reason = `could not make the state "${movedStateName}" in team ${team.key} (${error.message}). A workspace admin can add it under the team's workflow (type: canceled); then try again`;
    states.set(team.id, { error: reason });
    throw new Error(reason);
  }
}

/** One issue: where it was, and the move. Returns what to remember: `{ state: 'moved' | 'skipped' | 'failed', previous, error }`. */
async function moveOne(item, { project, credentials, fetch, states, comment, closed }) {
  try {
    const found = await withLinear(project, credentials, `Linear ${item.external_id}`, async (token) => (await linearQuery(issueQuery, { id: item.external_id }, { token, fetch })).issue);
    if (!found) return { state: 'failed', error: 'Linear does not have this issue any more' };
    const previous = { id: found.state.id, name: found.state.name, type: found.state.type };
    if (found.state.name === movedStateName) return { state: 'moved', previous: null, already: true };
    if (!closed && closedTypes.has(found.state.type)) return { state: 'skipped', previous, error: 'already closed in Linear' };
    const target = await stateFor(found.team, { project, credentials, fetch, states });
    await withLinear(project, credentials, `Linear ${item.external_id}`, async (token) => {
      const moved = await linearQuery(moveIssue, { id: found.id, input: { stateId: target.id } }, { token, fetch });
      if (!moved.issueUpdate?.success) throw new Error('Linear did not accept the change');
      if (comment) await linearQuery(commentOn, { input: { issueId: found.id, body: `Moved to pm as ${item.external_id}. This issue is no longer followed here.` } }, { token, fetch }).catch(() => {});
    });
    return { state: 'moved', previous };
  } catch (error) {
    return { state: 'failed', error: error.message };
  }
}

/**
 * Moves up to `limit` converted issues to "Moved to pm" (those not tried yet, plus the failed ones when `retry`). `comment` adds a one-line
 * comment to each, `closed` moves issues that were already closed too. `after` (the `last` of the call before) skips what that pass already did. Answers `{ done, remaining, last, failed: [{ id, external_id, error }] }`.
 */
export async function moveIssuesToPmState(store, project, conversion, { credentials, fetch, limit = 10, retry = false, comment = false, closed = false, after = 0 }) {
  if (conversion.status !== 'converted') return { done: 0, remaining: 0, failed: [] };
  const followUp = conversion.follow_up ?? {};
  const tried = (item) => followUp[item.task_id]?.linear?.state;
  const wanted = (item) => !tried(item) || (retry && tried(item) === 'failed');
  const due = [...conversion.items].sort((a, b) => a.task_id - b.task_id).filter((item) => item.task_id > after && wanted(item));
  const batch = due.slice(0, limit);
  const states = new Map();
  for (const item of batch) {
    const result = await moveOne(item, { project, credentials, fetch, states, comment, closed });
    followUp[item.task_id] = { ...followUp[item.task_id], linear: { ...result, at: new Date().toISOString() } };
    await store.saveConversionFollowUp(conversion.id, followUp);
  }
  const failed = conversion.items.filter((item) => tried(item) === 'failed').map((item) => ({ id: item.task_id, external_id: item.external_id, error: followUp[item.task_id].linear.error }));
  return { done: batch.length, remaining: due.length - batch.length, last: batch.at(-1)?.task_id ?? after, failed };
}

/** Puts the issues that were moved back in the state they were in. Answers the ones it could not (the conversion is undone either way). */
export async function restoreIssueStates(store, project, conversion, { credentials, fetch }) {
  const problems = [];
  for (const item of conversion.items) {
    const moved = conversion.follow_up?.[item.task_id]?.linear;
    if (moved?.state !== 'moved' || !moved.previous) continue;
    try {
      await withLinear(project, credentials, `Linear ${item.external_id}`, async (token) => {
        const found = (await linearQuery(issueQuery, { id: item.external_id }, { token, fetch })).issue;
        if (!found) throw new Error('Linear does not have this issue any more');
        await linearQuery(moveIssue, { id: found.id, input: { stateId: moved.previous.id } }, { token, fetch });
      });
    } catch (error) {
      problems.push({ external_id: item.external_id, error: error.message });
    }
  }
  return problems;
}
