// Starting AI reviews and taking their answers (ai-review.js has the prompt and the shapes): asked for with *Review* on a task's page, or
// by itself where AI review is on, once the agent that opened the pull request has stopped.

import { parseReview, presentReview, reviewPrompt, reviewSchema, reviewStanding } from './ai-review.js';
import { githubPullRequest, pullRequestDetails } from './pulls.js';

// A pull request that could not be read is not asked about again for a while: threads are reported every few seconds.
const retryMs = 5 * 60_000;
const clip = (text, length) => (String(text).length > length ? `${String(text).slice(0, length - 1)}…` : String(text));
const refuse = (status, message) => { throw Object.assign(new Error(message), { status }); };
const open = (state) => String(state || '').toLowerCase() === 'open';
const inT3 = (thread) => /^(https:\/\/app\.t3\.codes|t3code:\/)\/threads\//.test(thread.link || '') && /^[\w:.-]+$/.test(thread.thread_id || '');
const at = (value) => Date.parse(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`);

export function createAiReviews({ store, readPullRequest, demo = null, fetch }) {
  const failedReads = new Map();

  /** The task's open pull requests, the newest its agents opened first. */
  async function openPulls(task, threads) {
    const urls = threads.flatMap((thread) => [...(thread.pulls || []).filter((pull) => open(pull.state)).map((pull) => pull.url), ...(thread.pr_url && open(thread.pr_state) ? [thread.pr_url] : [])]);
    if (task.kind === 'pr' && task.state !== 'done') urls.push(task.url);
    else urls.push(...(await store.listLinkedPullRequests(task)).map((pull) => pull.url));
    return [...new Set(urls.filter(Boolean))];
  }

  /** The T3 thread a review is grouped with: the one that opened the pull request, else the task's newest. */
  function authorThread(threads, url) {
    const inT3s = threads.filter(inT3);
    const opened = inT3s.find((thread) => thread.pr_url === url || (thread.pulls || []).some((pull) => pull.url === url));
    return (opened || inT3s[0])?.thread_id ?? null;
  }

  async function details(task, url) {
    const found = githubPullRequest(url) || refuse(409, 'AI review reads GitHub pull requests only');
    const external = `${found.repo}#${found.number}`;
    const made = demo?.pullDetails(external);
    if (made) return { ...made, ...found };
    const read = await readPullRequest({ external_id: external, project_id: task.project_id }, ({ repo, number, token }) => pullRequestDetails(repo, number, { token, fetch }));
    return { ...read, ...found };
  }

  /** Queues a review of one of the task's pull requests (`url`, else the newest open one) at its head commit now. */
  async function start(task, { url = null, auto = false, pull = null } = {}) {
    const threads = await store.listThreads(task.id);
    const urls = await openPulls(task, threads);
    const chosen = url || urls[0] || refuse(404, 'This task has no open pull request');
    if (url && !urls.includes(url)) refuse(404, 'That is not one of this task\'s open pull requests');
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    if (!project?.repos?.length) refuse(409, `Set a repository folder on ${project ? project.name : 'the task\'s project'} first`);
    const running = (await store.listReviews(task.id)).map((review) => presentReview(review)).find((review) => review.pr_url === chosen && review.status === 'running');
    if (running) refuse(409, 'A review of that pull request is already running');
    const read = pull || await details(task, chosen);
    if (read.state !== 'open') refuse(409, 'That pull request is not open');
    const provider = project.review_provider && project.review_model ? project.review_provider : null;
    const model = provider ? project.review_model : null;
    const review = await store.createReview({ taskId: task.id, prUrl: chosen, headSha: read.head_sha, provider, model, auto });
    const launch = await store.createLaunch({
      taskId: task.id, projectId: project.id, action: 'review', title: task.title,
      options: {
        review_id: review.id, prompt: reviewPrompt(task, { url: chosen, base: read.base_ref, sha: read.head_sha, thread: authorThread(threads, chosen) }), schema: reviewSchema,
        repos: project.repos, repository: read.repo, number: read.number, sha: read.head_sha, ...(provider && { provider, model })
      }
    });
    return presentReview(await store.updateReview(review.id, { launch_id: launch.id }));
  }

  /** Where a run is: its thread, once `pm agent` has found it, so it can be opened while it works. */
  async function progress(launch, { thread_id: thread, link }) {
    const id = launch.options?.review_id;
    if (id && thread) await store.updateReview(id, { thread_id: String(thread).slice(0, 64), link: link ? String(link).slice(0, 1024) : null });
  }

  /** What `pm agent` said a run came to. */
  async function finish(launch, { ok, message, output }) {
    const review = launch.options?.review_id ? await store.getReview(launch.options.review_id) : null;
    if (!review || review.status !== 'running') return;
    const parsed = ok ? parseReview(output?.output, output?.reply) : null;
    const done = await store.updateReview(review.id, {
      finished_at: new Date().toISOString(),
      ...(output?.thread_id && { thread_id: String(output.thread_id).slice(0, 64) }), ...(output?.link && { link: String(output.link).slice(0, 1024) }),
      ...(parsed || { status: 'failed', error: clip(ok ? 'The reviewer did not answer in the shape asked for' : message || 'The review failed', 1000) })
    });
    await notify(done);
  }

  async function notify(review) {
    const task = await store.getTask(review.task_id);
    if (!task || !store.recordNotification) return;
    const title = review.status === 'changes' ? `AI review: ${reviewStanding(review)}` : review.status === 'passed' ? 'AI review passed' : 'AI review failed';
    await store.recordNotification({
      kind: 'agent', task_id: task.id, client_id: task.client_id ?? null, project_id: task.project_id ?? null, url: `/tasks/${task.id}`,
      title: `${title}: ${clip(task.title, 150)}`, body: review.status === 'failed' ? review.error : review.findings[0]?.title ?? review.meets_task
    }).catch(() => {});
  }

  /** Whether the agent that wrote the code has stopped: no thread of the task is working, asking or waiting on a command. */
  const stopped = (threads) => threads.every((thread) => ['idle', 'settled'].includes(thread.status) && !thread.question && !['process', 'question'].includes(thread.reason));

  /**
   * Where AI review is on: reviews the pull request once its agent has stopped and its checks are not failing. A new commit is reviewed
   * again by itself only after you sent the last review's findings. Called when `pm agent` reports the task's threads; never throws.
   */
  async function auto(task) {
    if (!task?.ai_review || task.state === 'done' || task.kind === 'pr') return;
    try {
      const threads = await store.listThreads(task.id);
      // Only what the task's agents opened: a pull request someone else wrote is reviewed when you ask.
      const authored = threads.filter((thread) => thread.pr_url && open(thread.pr_state));
      if (!authored.length || !stopped(threads) || task.pr_status?.checks === 'failing') return;
      const url = authored[0].pr_url;
      const last = (await store.listReviews(task.id)).map((review) => presentReview(review)).find((review) => review.pr_url === url);
      // The author has to have had a turn since the findings were sent. A failed review has none: it is tried again at a new commit.
      const failed = last?.status === 'failed';
      if (last && !failed && !(last.sent_at && authored[0].status_since && at(authored[0].status_since) > at(last.sent_at))) return;
      if (Date.now() - (failedReads.get(url) || 0) < retryMs) return;
      const read = await details(task, url).catch((error) => { failedReads.set(url, Date.now()); throw error; });
      // After a failure nothing else limits how often GitHub is asked for the head.
      if (failed && read.head_sha === last.head_sha) failedReads.set(url, Date.now());
      if (read.pr_checks === 'failing' || read.head_sha === last?.head_sha) return;
      await start(task, { url, auto: true, pull: read });
    } catch {
      // A review that could not start must not fail the report that noticed it; the button on the task says why.
    }
  }

  return { start, progress, finish, auto, openPulls, details };
}
