// What has happened to one task, from what pm keeps: its agent threads, the AI's research and design runs, its pull requests and its wrap-up.
// Newest first, one line each. Comments are the source's (GET /tasks/:id/comments): the apps put them in the same list by time.

const numberOf = (url) => String(url || '').match(/\/pull\/(\d+)/)?.[1] ?? String(url || '').match(/#(\d+)$/)?.[1] ?? null;
const pullName = (url) => { const number = numberOf(url); return number ? `Pull request #${number}` : 'Pull request'; };
const runNames = { research: 'Research', design: 'Design' };

/** [{ kind, at, text, url? }] where `kind` is agent, run, pull_request or wrap_up. */
export function taskActivity({ threads = [], runs = [], pulls = [], wrapUp = null, fixes = [] }) {
  const events = [];
  const add = (kind, at, text, url = null) => {
    // A store may give a Date or a string; one that is no time at all is left out rather than failing the task's page.
    const when = new Date(typeof at === 'string' ? at.replace(/Z+$/, 'Z') : at ?? NaN);
    if (!Number.isNaN(when.getTime())) events.push({ kind, at: when.toISOString(), text, ...(url && { url }) });
  };
  for (const thread of threads) {
    add('agent', thread.created_at, 'Agent started', thread.link);
    if (['idle', 'settled'].includes(thread.status)) add('agent', thread.status_since, thread.question ? 'Agent asked a question' : 'Agent finished', thread.link);
    if (thread.merged_at && thread.pr_url) add('pull_request', thread.merged_at, `${pullName(thread.pr_url)} merged`, thread.pr_url);
  }
  for (const run of runs) {
    const name = runNames[run.action] || 'Run';
    if (run.status === 'done') add('run', run.finished_at, `${name} finished`);
    else if (run.status === 'failed') add('run', run.finished_at, `${name} failed`);
    else add('run', run.started_at || run.created_at, `${name} started`);
  }
  for (const pull of pulls) add('pull_request', pull.source_created_at, `${pullName(pull.url)} opened`, pull.url);
  const sent = { checks: 'Sent failing checks to the agent', review: 'Sent review findings to the agent', gave_up: 'Checks still failing: left to you' };
  for (const fix of fixes) add('agent', fix.created_at, sent[fix.kind], fix.pr_url);
  add('wrap_up', wrapUp?.created_at, 'Wrapped up');
  return events.sort((left, right) => right.at.localeCompare(left.at));
}
