// The notifier: looks for what is worth telling (overdue tasks, review requests, failing sources), makes each person's morning digest and
// delivers what has built up. What a sync notices about a task as it reads it (checks, reviews, a new assignment) and what agents
// report are recorded where they are seen (observe.js); this is the rest, run on a timer.
import { loadCredentials, oauthSettings, providerLabels } from '../accounts.js';
import { dayOf, minutesOf, toMinutes } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { syncSettings } from '../sync.js';
import { buildDigest } from './digest.js';
import { createDelivery } from './deliver.js';
import { createApnsSender } from './apns.js';
import { accountBrokenNotification, followUpNotification, followUpTasks, overdueNotification, overdueSummary, overdueTasks, reviewRequestNotification, sourceFailingNotification } from './detect.js';
import { fetchReviewRequests } from './reviews.js';

// A source has to fail this many syncs in a row before it is worth a message; a blip is not.
export const failingStreak = 3;
// More than this many new at once are recorded without being announced one by one.
const flood = 5;
// GitHub is asked about review requests this often (the timed sync is every ten minutes, so this is not the bottleneck).
const reviewCheckMs = 5 * 60_000;
// A digest is still sent this long after its time (the server was down, or quiet hours held it).
const digestWindowMinutes = 360;
const stateName = 'notifications_state';

export function createNotifier({
  store, fetch = globalThis.fetch, settings = syncSettings(), oauth = oauthSettings(), sender = createApnsSender(), mailer,
  appUrl = process.env.PUBLIC_APP_URL, now = () => new Date(), pulse = null, log = console
} = {}) {
  const delivery = createDelivery({ store, sender, ...(mailer && { mailer }), appUrl, now, log });
  let lastPrune = 0;

  async function readState() {
    try {
      return { runs: {}, failing: {}, broken: {}, baselined: [], reviews: [], reviews_checked_at: 0, ...JSON.parse(await store.getSetting(stateName) || '{}') };
    } catch {
      return { runs: {}, failing: {}, broken: {}, baselined: [], reviews: [], reviews_checked_at: 0 };
    }
  }
  const writeState = (state) => store.setSetting(stateName, JSON.stringify(state));

  /**
   * Records what was found. What was already there the first time a kind is looked for is kept without being announced, and
   * a flood is recorded quietly with one notification that sums it up.
   */
  async function announce(state, kind, items, { summary = null } = {}) {
    const recorded = await store.notificationKeysRecorded(items.map((item) => item.key));
    const fresh = items.filter((item) => !recorded.has(item.key));
    const first = !state.baselined.includes(kind);
    if (first) state.baselined.push(kind);
    if (!fresh.length) return 0;
    const quiet = first || fresh.length > flood;
    let count = 0;
    for (const item of fresh) if (await store.recordNotification({ ...item, silent: quiet })) count += 1;
    if (quiet && !first && summary) {
      await store.recordNotification(summary(fresh));
      return 1;
    }
    return quiet ? 0 : count;
  }

  async function scanSources(state) {
    let recorded = 0;
    for (const run of await store.listSyncRuns()) {
      if (!run.finished_at || state.runs[run.source] === run.finished_at) continue;
      state.runs[run.source] = run.finished_at;
      if (run.ok) {
        delete state.failing[run.source];
        continue;
      }
      const streak = state.failing[run.source] ||= { count: 0, since: run.finished_at };
      streak.count += 1;
      if (streak.count === failingStreak) {
        const label = providerLabels[run.source] || run.source;
        if (await store.recordNotification(sourceFailingNotification({ source: run.source, label, streak: streak.count, message: run.message, since: streak.since }))) recorded += 1;
      }
    }
    return recorded;
  }

  async function scanAccounts(state) {
    let recorded = 0;
    const broken = (await store.listAccounts()).filter((account) => !account.disabled && account.status === 'needs_reconnect');
    for (const account of broken) {
      if (state.broken[account.id]) continue;
      state.broken[account.id] = now().toISOString();
      const item = accountBrokenNotification({ account, label: providerLabels[account.provider] || account.provider, since: state.broken[account.id] });
      if (await store.recordNotification(item)) recorded += 1;
    }
    for (const id of Object.keys(state.broken)) if (!broken.some((account) => String(account.id) === id)) delete state.broken[id];
    return recorded;
  }

  async function scanOverdue(state, { scheduledTasks }) {
    const today = dayOf(now(), planningZone(await loadPlanning(store).catch(() => ({}))));
    const [scheduled, projects] = await Promise.all([scheduledTasks(), store.listProjects({ status: 'all' })]);
    const late = overdueTasks(scheduled, today, { assignedOnly: new Set(projects.filter((project) => project.assigned_only).map((project) => project.id)) });
    const byKey = new Map(late.map((item) => [overdueNotification(item).key, item]));
    return announce(state, 'overdue', late.map(overdueNotification), { summary: (fresh) => overdueSummary(fresh.map((item) => byKey.get(item.key)), today) });
  }

  async function scanFollowUps(state, { scheduledTasks }) {
    const today = dayOf(now(), planningZone(await loadPlanning(store).catch(() => ({}))));
    const due = followUpTasks(await scheduledTasks(), today);
    return announce(state, 'follow_up', due.map(followUpNotification));
  }

  async function scanReviewRequests(state, { force = false } = {}) {
    if (!force && now().getTime() - state.reviews_checked_at < reviewCheckMs) return 0;
    const projects = await store.listProjects({ status: 'all' });
    const repos = projects.flatMap((project) => project.github_repos || []);
    if (!repos.length) return 0;
    const credentials = await loadCredentials(store, settings, { oauth, fetch });
    if (!credentials.github.length) return 0;
    const { requests, checked } = await fetchReviewRequests(credentials.github, repos, { fetch });
    if (!checked) return 0;
    state.reviews_checked_at = now().getTime();
    state.reviews = requests;
    const projectOf = (repo) => projects.find((project) => (project.github_repos || []).some((name) => name.toLowerCase() === repo.toLowerCase()));
    return announce(state, 'review_requested', requests.map((request) => reviewRequestNotification(request, projectOf(request.repo))));
  }

  async function createDigests(state) {
    let recorded = 0;
    const at = now();
    for (const row of await store.listNotificationSettings()) {
      if (row.settings.channel === 'neither' || !row.settings.digest) continue;
      const zone = planningZone(await loadPlanning(store, row.user_id).catch(() => ({})));
      const today = dayOf(at, zone);
      const minutes = minutesOf(at, zone);
      const start = toMinutes(row.settings.digest_time);
      if (start === null || minutes < start || minutes > start + digestWindowMinutes || row.last_digest_on === today) continue;
      if (!await store.claimDigest(row.user_id, today)) continue;
      const digest = await buildDigest(store, { now: at, zone, reviews: state.reviews });
      if (digest.empty) continue;
      if (await store.recordNotification({ kind: 'digest', key: `digest:${row.user_id}:${today}`, user_id: row.user_id, title: digest.title, body: digest.body, url: '/', data: { sections: digest.sections } })) recorded += 1;
    }
    return recorded;
  }

  return {
    delivery,
    /** The pull requests GitHub last said you were asked to review (for the pull requests pm follows): `{ repo, number, title, url, author, draft }`. */
    async reviewRequests() {
      return (await readState()).reviews || [];
    },
    /** The digest this person would get now, without sending it. */
    async previewDigest(userId) {
      const zone = planningZone(await loadPlanning(store, userId).catch(() => ({})));
      return buildDigest(store, { now: now(), zone, reviews: (await readState()).reviews });
    },
    /** Makes and sends this person's digest now (a morning message, ahead of its time). */
    async sendDigest(userId) {
      const digest = await this.previewDigest(userId);
      if (!digest.empty) await store.recordNotification({ kind: 'digest', key: `digest:${userId}:${digest.day}:${now().getTime()}`, user_id: userId, title: digest.title, body: digest.body, url: '/', data: { sections: digest.sections } });
      return digest;
    },
    /** One look: record what is new, make the digests, send what is due. Each part fails on its own. */
    async tick() {
      const state = await readState();
      let recorded = 0;
      // The scheduled tasks are the heaviest read of a tick, and the overdue and follow-up scans both want them: read them once.
      let scheduled;
      const scheduledTasks = () => (scheduled ||= store.listTasks({ scheduled: true, limit: 2000 }));
      for (const [name, run] of [['sources', scanSources], ['accounts', scanAccounts], ['overdue', scanOverdue], ['follow_up', scanFollowUps], ['reviews', scanReviewRequests], ['digest', createDigests]]) {
        try {
          recorded += await run(state, { scheduledTasks });
        } catch (error) {
          log.error(`notifications: ${name}:`, error);
        }
      }
      await writeState(state).catch((error) => log.error('notifications: could not save its state:', error));
      let sent = 0;
      try {
        sent = await delivery.deliverAll();
      } catch (error) {
        log.error('notifications: delivery:', error);
      }
      if (now().getTime() - lastPrune > 3_600_000) {
        lastPrune = now().getTime();
        await store.pruneNotifications?.().catch(() => {});
      }
      if (recorded) pulse?.bump({ search: false });
      return { recorded, sent };
    }
  };
}
