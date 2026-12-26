import { commentReaders } from '../comments.js';
import { loadPlanning } from '../planning/settings.js';
import { choiceLimits, readRecommendation, recommendKey, recommendRequest, taskMaterial } from '../recommend.js';
import { agentResponse } from '../research.js';
import { isDay } from '../task-filters.js';
import { fail, text } from './inputs.js';

export function recommendationRoutes({ agentStatus, fetch, findTask, store, v1, writeAtSource }) {
  // Decide's recommendation (SDC-335): the AI picks one of the `choices` a card offers. About a task (`task_id`; pm gathers what it knows) or
  // something the app has in hand, such as an email (`context`). 202 `{ id, status }`, then poll GET /recommendations/:launch. When the AI
  // cannot run (no agent, or switched off in the planning settings) there is simply none: 200 `{ status: 'done', choice: null }`.
  v1.post('/recommendations', async (req, res) => {
    const { choices, task_id: taskId, context, why, today: given } = req.body ?? {};
    const offered = Array.isArray(choices) ? choices.map((choice) => (typeof choice === 'string' ? choice.trim().slice(0, choiceLimits.length) : '')).filter(Boolean) : [];
    if (offered.length < 2 || offered.length > choiceLimits.count) fail(400, `choices must be 2 to ${choiceLimits.count} texts`);
    if (given !== undefined && !isDay(given)) fail(400, 'today must be a day like 2026-12-17');
    if (!taskId && !text(context)) fail(400, 'Give the task_id, or the context to decide from');
    const task = taskId ? await findTask(taskId) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    if (planning.use_claude === false || !(await agentStatus()).ai_online) return res.json({ id: null, status: 'done', choice: null, reason: null });
    const material = task ? taskMaterial({
      task,
      // Read where they live; a source that cannot be reached leaves them out.
      comments: commentReaders[task.source] ? await writeAtSource(task, (token) => commentReaders[task.source](task, { token, fetch, store })).catch(() => []) : [],
      threads: await store.listThreads(task.id),
      pulls: await store.listLinkedPullRequests(task),
      response: agentResponse(task, await store.latestAgentRun(task.id))
    }) : String(context).slice(0, 6000);
    const asked = { choices: offered, material, why: text(why), today: given || new Date().toISOString().slice(0, 10), model: planning.claude_model || null };
    const key = recommendKey(asked);
    const before = await store.findRecommendation(key);
    if (before) return res.status(before.status === 'done' ? 200 : 202).json(recommendationAnswer(before));
    const request = recommendRequest(asked);
    const launch = await store.createLaunch({ projectId: task?.project_id ?? null, action: 'ai', title: task ? `Recommendation for ${task.title}`.slice(0, 200) : 'Recommendation', options: { purpose: 'recommend', key, choices: offered, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  const recommendationAnswer = (launch) => {
    const settled = ['done', 'failed', 'expired'].includes(launch.status);
    const found = launch.status === 'done' ? readRecommendation(launch.output, launch.options.choices) : null;
    return { id: launch.id, status: settled ? 'done' : launch.status, choice: found?.choice ?? null, reason: found?.reason ?? null };
  };
  v1.get('/recommendations/:launch', async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'recommend') fail(404, 'Recommendation not found');
    res.json(recommendationAnswer(launch));
  });
}
