import { canMerge, githubPullRequest, mergePullRequest, previewUrl, pullRequestDetails } from '../pulls.js';
import { fail, text } from './inputs.js';

/** One of a task's pull requests, read live from GitHub, and merging it. */
export function taskPullRoutes({ demo, fetch, findTask, pullRequestOf, pullRequestUrls, readPullRequest, sync, v1 }) {
  // Where a task's pull request stands, live: what it is (who wrote it, its description and size, who reviews it), its checks, the review
  // threads still open, what was asked for, where it can be previewed and whether pm can merge it. `url` picks one of the task's pull
  // requests (the one it is, the ones that name it, the ones its agents opened); without it, the first. GitHub pull requests only.
  v1.get('/tasks/:id/pull-request', async (req, res) => res.json(await detailsOf(await pullFor(await findTask(req.params.id), text(req.query.url)))));
  // Merges the task's pull request at GitHub: { url?, head_sha }. `head_sha` is the commit that was on screen; anything pushed since refuses it.
  v1.post('/tasks/:id/pull-request/merge', async (req, res) => {
    const task = await findTask(req.params.id);
    const pull = await pullFor(task, text(req.body?.url));
    const sha = text(req.body?.head_sha) || fail(400, 'head_sha is the commit to merge');
    const details = await readPullRequest(pull, async ({ repo, number, token }) => {
      const found = await pullRequestDetails(repo, number, { token, fetch });
      if (found.head_sha !== sha) throw Object.assign(new Error('Commits were pushed since you looked. Refresh and check them first'), { status: 409 });
      if (!canMerge(found)) throw Object.assign(new Error('GitHub does not have this pull request ready to merge'), { status: 409 });
      await mergePullRequest(found, sha, { token, fetch });
      return found;
    });
    resync(pull);
    res.json({ url: details.url, message: `Merged pull request #${details.number}` });
  });
  /** Reads the pull request's project from GitHub again after pm changed something there, without waiting for it. */
  const resync = (pull) => sync({ sources: ['github'], projectIds: pull.project_id ? [pull.project_id] : null }).catch(() => {});
  /** The pull request `url` names, when it is one of the task's; without it, the task's own (or the first that names it). */
  async function pullFor(task, url) {
    if (!url) return pullRequestOf(task);
    if (!(await pullRequestUrls(task)).includes(url)) fail(404, 'That is not one of this task\'s pull requests');
    const found = githubPullRequest(url) || fail(409, 'pm reads the details of GitHub pull requests only');
    return { external_id: `${found.repo}#${found.number}`, project_id: task.project_id };
  }
  async function detailsOf(pull) {
    // The demo data answers for its made-up pull requests: nothing is asked of GitHub.
    const made = demo?.pullDetails(pull.external_id);
    if (made) return { ...made, can_merge: canMerge(made) };
    return readPullRequest(pull, async ({ repo, number, token }) => {
      const found = await pullRequestDetails(repo, number, { token, fetch });
      return { ...found, can_merge: canMerge(found), preview_url: found.state === 'open' ? await previewUrl(repo, number, { token, fetch }) : null };
    });
  }
}
