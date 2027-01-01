// `POST /launches/claim`: how `pm agent` gets its work (see agent-hosts.js for which agent gets what).
import { recoverLaunches } from '../launch-recovery.js';
import { databaseCheckMs, launchWaiter, maxClaimSeconds } from '../launch-wait.js';
import { text } from './inputs.js';

export function claimRoutes({ agentHosts, pulse, store, taskForLaunch, v1 }) {
  // `pm agent` asks for work with this. With `wait` (seconds) the request is held until a launch is queued, so it starts at once; it
  // also answers when an app is opened or closed (the `viewing` the agent sends is what it last knew), when the agent goes, or when
  // the time is up. `long_poll` in the answer tells the agent it was talking to a server that holds the request. `standby`: an agent
  // for when the Mac is offline, which is given only the AI's work.
  // Asked once by `pm agent` as it starts: what it had not finished (launch-recovery.js).
  v1.post('/launches/recover', async (req, res) => {
    res.json(await recoverLaunches(store, { host: text(req.body?.host)?.slice(0, 255) ?? null, standby: req.body?.standby === true }));
  });

  v1.post('/launches/claim', async (req, res) => {
    const host = text(req.body?.host)?.slice(0, 255) ?? null;
    const standby = req.body?.standby === true;
    await agentHosts.seen({ host, standby });
    const claim = async () => {
      const may = await agentHosts.claimable({ standby });
      return may && store.claimLaunch({ host, standby, ...may });
    };
    let launch = await claim();
    const seconds = Math.min(Math.max(Number(req.body?.wait) || 0, 0), maxClaimSeconds);
    if (!launch && seconds > 0) {
      const known = typeof req.body?.viewing === 'boolean' ? req.body.viewing : null;
      const seenTasks = Array.isArray(req.body?.viewed_tasks) ? JSON.stringify(req.body.viewed_tasks) : null;
      const left = new AbortController();
      res.on('close', () => left.abort());
      let lookedAt = Date.now();
      const why = await launchWaiter.wait({
        seconds, signal: left.signal,
        ready: async () => {
          if (known !== null && pulse.viewing() !== known) return true;
          if (seenTasks !== null && JSON.stringify(pulse.viewedTasks()) !== seenTasks) return true;
          if (Date.now() - lookedAt < databaseCheckMs) return false;
          lookedAt = Date.now();
          const may = await agentHosts.claimable({ standby });
          return Boolean(may) && store.hasQueuedLaunch(may.actions);
        }
      });
      // An agent that left must not be handed a launch it will never run.
      if (why === 'gone') return undefined;
      launch = await claim();
    }
    // `viewing`: an app is open on someone's screen, so the agent keeps the Mac's side (notes, threads) closer in step. `notes` is
    // what changes when pm's notes do, so the agent reads the list of them only when it has (a held claim answers when it changes).
    const notes = await store.pmNotesVersion();
    const viewed_tasks = pulse.viewedTasks();
    // Overnight work is waiting or running, so the Mac should not sleep (`pm agent` holds it awake while it is plugged in).
    const keep_awake = (await store.listOvernight({ statuses: ['queued', 'running'] })).length > 0;
    if (!launch) return res.json({ keep_awake, launch: null, viewing: pulse.viewing(), viewed_tasks, long_poll: true, notes });
    const task = launch.task_id ? await store.getTask(launch.task_id) : null;
    const project = launch.project_id ? await store.getProject(launch.project_id) : null;
    // A planning job carries the request for Claude (the facts, the rules, the answer's shape).
    const plan = launch.action === 'plan' ? await store.getPlan(launch.options?.plan_id) : null;
    // A question for AI (tasks from a note) carries its request; the answer comes back with the finish.
    const ai = launch.action === 'ai' ? launch.options?.request ?? null : null;
    // The branch chosen when it was queued wins over one worked out from the title now, which a rename would have changed.
    const forLaunch = task && await taskForLaunch(task, { branch: launch.options?.branch });
    return res.json({ keep_awake, launch, viewing: pulse.viewing(), viewed_tasks, long_poll: true, notes, task: forLaunch, project, ...(plan?.request && { plan: { id: plan.id, ...plan.request } }), ...(ai && { ai }) });
  });
}
