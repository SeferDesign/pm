// The notifier: looks for what is worth telling (overdue tasks, review requests, failing sources), makes each person's morning digest and
// delivers what has built up. What a sync notices about a task as it reads it (checks, reviews, a new assignment) and what agents
// report are recorded where they are seen (observe.js); this is the rest, run on a timer.
import { loadCredentials, oauthSettings, providerLabels } from '../accounts.js';
import { bizEndpoints } from '../biz.js';
import { clickupWebhookComment, fetchGithubMentions, fetchLinearMentions, mentionWindowMs } from '../mentions.js';
import { dayOf, minutesOf, toMinutes } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { syncSettings } from '../sync.js';
import { buildDigest } from './digest.js';
import { createDelivery } from './deliver.js';
import { createApnsSender } from './apns.js';
import { accountBrokenNotification, followUpNotification, followUpTasks, overdueNoticeMinutes, overdueNotification, overdueSummary, overdueTasks, mentionNotification, retainerNotification, reviewRequestNotification, sourceFailingNotification } from './detect.js';
import { fetchReviewRequests } from './reviews.js';
import { readRetainers } from '../retainers.js';
import { readNeedsMe } from '../needs-me.js';
import { ownerId } from '../routing/access.js';

// A source has to fail this many syncs in a row before it is worth a message; a blip is not.
export const failingStreak = 3;
// More than this many new at once are recorded without being announced one by one.
const flood = 5;
// GitHub is asked about review requests this often (the timed sync is every ten minutes, so this is not the bottleneck).
const reviewCheckMs = 5 * 60_000;
// And about mentions, and how many are kept (the newest).
const mentionCheckMs = 5 * 60_000;
const mentionsKept = 100;
// Retainers are read from Biz this often (each client is two requests there).
const retainerCheckMs = 30 * 60_000;
// A digest is still sent this long after its time (the server was down, or quiet hours held it).
const digestWindowMinutes = 360;
// An icon's number is pushed when it changes, and again this often: the app sets it too while it is open, so the last one pushed
// is not always what the icon shows.
const badgeRefreshMs = 30 * 60_000;
/** How old the mail counted for a badge may be: the badge is looked at every tick, Gmail is not. */
const badgeMailMs = 5 * 60_000;
const stateName = 'notifications_state';

export function createNotifier({
  store, fetch = globalThis.fetch, settings = syncSettings(), oauth = oauthSettings(), sender = createApnsSender(), mailer,
  appUrl = process.env.PUBLIC_APP_URL, now = () => new Date(), pulse = null, log = console, gmail = undefined
} = {}) {
  const delivery = createDelivery({ store, sender, ...(mailer && { mailer }), appUrl, now, log });
  let lastPrune = 0;

  const freshState = () => ({ runs: {}, failing: {}, broken: {}, baselined: [], reviews: [], reviews_checked_at: 0, mentions: [], mentions_checked_at: 0, retainers_checked_at: 0, mentions_modified: {}, mentions_dismissed: [] });

  async function readState() {
    try {
      return { ...freshState(), ...JSON.parse(await store.getSetting(stateName) || '{}') };
    } catch {
      return freshState();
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
    const zone = planningZone(await loadPlanning(store).catch(() => ({})));
    if (minutesOf(now(), zone) < overdueNoticeMinutes) return 0;
    const today = dayOf(now(), zone);
    const [scheduled, projects] = await Promise.all([scheduledTasks(), store.listProjects({ status: 'all' })]);
    const late = overdueTasks(scheduled, today, { assignedOnly: new Set(projects.filter((project) => project.assigned_only).map((project) => project.id)) });
    const byKey = new Map(late.map((item) => [overdueNotification(item).key, item]));
    return announce(state, 'overdue', late.map(overdueNotification), { summary: (fresh) => overdueSummary(fresh.map((item) => byKey.get(item.key)), today) });
  }

  async function scanFollowUps(state, { scheduledTasks }) {
    const today = dayOf(now(), planningZone(await loadPlanning(store).catch(() => ({}))));
    const due = followUpTasks(await scheduledTasks(), today, now().getTime());
    return announce(state, 'follow_up', due.map(followUpNotification));
  }

  /** Clients whose retainer is heading for an overrun or for under-use (see `retainerWarning`), told once per client, period and kind. */
  async function scanRetainers(state, { force = false } = {}) {
    if (!force && now().getTime() - (state.retainers_checked_at || 0) < retainerCheckMs) return 0;
    // A paused client is not worked on, so it being behind pace is not a warning.
    const clients = (await store.listClients({ status: 'active' })).filter((client) => client.retainer_hours && client.biz_client_id);
    if (!clients.length) return 0;
    const chosen = await store.getSetting('biz_environment');
    if (chosen || !oauth.biz) oauth.biz = bizEndpoints(chosen);
    const credentials = await loadCredentials(store, settings, { oauth, fetch });
    if (!credentials.biz.length) return 0;
    const planning = await loadPlanning(store).catch(() => ({ workdays: [] }));
    const items = await readRetainers(clients, { credentials, oauth, fetch, today: dayOf(now(), planningZone(planning)), workdays: planning.workdays?.length ? planning.workdays : [1, 2, 3, 4, 5] });
    // Biz not answering for anyone is not a reading: try again next tick.
    if (!items.some((item) => item.available)) return 0;
    state.retainers_checked_at = now().getTime();
    return announce(state, 'retainer', items.filter((item) => item.warning).map(retainerNotification));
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

  /** The mentions still worth showing: not dismissed, and not older than the window. */
  const liveMentions = (state, at = now().getTime()) => (state.mentions || []).filter((mention) => !state.mentions_dismissed.includes(mention.key) && at - Date.parse(mention.at) < mentionWindowMs);

  /** Keeps `found` (newest first, capped) and tells what is new. A mention is announced once, and not when it was there the first time one was looked for. */
  async function takeMentions(state, found, { projects }) {
    state.mentions = found.sort((left, right) => String(right.at).localeCompare(String(left.at))).slice(0, mentionsKept);
    const fresh = liveMentions(state);
    const projectOf = (mention) => projects.find((project) => {
      const repo = String(mention.ref || '').split('#')[0].toLowerCase();
      return mention.source === 'github' ? (project.github_repos || []).some((name) => name.toLowerCase() === repo) : false;
    });
    return announce(state, 'mention', fresh.map((mention) => mentionNotification(mention, { project: projectOf(mention) })));
  }

  async function scanMentions(state, { force = false } = {}) {
    if (!force && now().getTime() - state.mentions_checked_at < mentionCheckMs) return 0;
    const projects = await store.listProjects({ status: 'all' });
    const repos = projects.flatMap((project) => project.github_repos || []);
    const targets = projects.flatMap((project) => project.linear_targets || []);
    if (!repos.length && !targets.length) return 0;
    const credentials = await loadCredentials(store, settings, { oauth, fetch });
    const [github, linear] = await Promise.all([
      credentials.github.length ? fetchGithubMentions(credentials.github, repos, { fetch, since: state.mentions_modified, earlier: state.mentions, now: now().getTime() }) : { mentions: [], checked: 0, modified: state.mentions_modified, kept: [] },
      credentials.linear.length ? fetchLinearMentions(credentials.linear, targets, { fetch, now: now().getTime() }) : { mentions: [], checked: 0 }
    ]);
    if (!github.checked && !linear.checked) return 0;
    state.mentions_checked_at = now().getTime();
    state.mentions_modified = github.modified;
    // What a source could not be asked (or said "nothing changed" about) keeps what it said last time; ClickUp's come from webhooks and stay.
    const kept = state.mentions.filter((mention) => (mention.source === 'clickup') || (mention.source === 'github' && (!github.checked || github.kept.includes(mention.account))) || (mention.source === 'linear' && !linear.checked));
    return takeMentions(state, [...github.mentions, ...linear.mentions, ...kept].filter((mention, index, all) => all.findIndex((other) => other.key === mention.key) === index), { projects });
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

  /** Keeps the Needs Me count on the icon of each iPhone and iPad that asked for it, quiet hours or not (it makes no sound). */
  async function updateBadges(state) {
    if (!sender.configured) return;
    const byUser = Map.groupBy(await store.listBadgeDevices(), (device) => device.user_id);
    for (const [userId, devices] of byUser) {
      try {
        const at = now();
        const today = dayOf(at, planningZone(await loadPlanning(store, userId).catch(() => ({}))));
        const { count, mail } = await readNeedsMe({
          store, userId, today, fetch, gmail, reviews: state.reviews || [], mentions: liveMentions(state), now: at.getTime(),
          credentials: () => loadCredentials(store, settings, { oauth, fetch }),
          // Email is the owner's alone.
          withEmail: Number(userId) === await ownerId(store), mailMaxAge: badgeMailMs
        });
        // A count without the mail Gmail did not give would take it off the icon for a minute: wait for the next look.
        if (mail.failed) continue;
        const due = devices.filter((device) => device.badge_count !== count || at.getTime() - Date.parse(device.badge_sent_at || 0) >= badgeRefreshMs);
        if (!due.length) continue;
        for (const result of await sender.badge(due, count)) {
          if (result.gone) await store.deletePushDevice(result.device.token);
          else if (result.ok) await store.setBadgeSent(result.device.token, count, at);
          else log.error(`notifications: badge for user ${userId}:`, result.reason || `status ${result.status}`);
        }
      } catch (error) {
        log.error(`notifications: badge for user ${userId}:`, error);
      }
    }
  }

  return {
    delivery,
    /** The pull requests GitHub last said you were asked to review (for the pull requests pm follows): `{ repo, number, title, url, author, draft }`. */
    async reviewRequests() {
      return (await readState()).reviews || [];
    },
    /** What GitHub, Linear and ClickUp last said of you being @-mentioned (for what pm follows), newest first: `{ key, source, ref, title, url, by, excerpt, at }`. */
    async mentions() {
      return liveMentions(await readState());
    },
    /** Takes a mention off the list. A newer one on the same thread has another key, so it comes back. */
    async dismissMention(key) {
      const state = await readState();
      state.mentions_dismissed = [...new Set([...state.mentions_dismissed, String(key)])].slice(-500);
      state.mentions = (state.mentions || []).filter((mention) => mention.key !== key);
      await writeState(state);
      pulse?.bump({ search: false });
    },
    /**
     * What a verified webhook tells besides "read this source again" (see webhooks.js): ClickUp's list cannot say what was said on a task, so
     * a comment posted there is kept as the task's latest, and one that tags you becomes a mention.
     */
    async webhook(source, body) {
      if (source !== 'clickup' || body?.event !== 'taskCommentPosted') return null;
      const credentials = await loadCredentials(store, settings, { oauth, fetch });
      if (!credentials.clickup.length) return null;
      const task = await store.getTaskByExternalId('clickup', String(body.task_id)).catch(() => null);
      const heard = await clickupWebhookComment(body, { credentials: credentials.clickup, task, fetch });
      if (!heard) return null;
      if (task && heard.comment.at) await store.recordComment('clickup', String(body.task_id), { at: heard.comment.at, by: heard.comment.by?.name || null, mine: heard.mine });
      if (!heard.mention) return heard;
      const state = await readState();
      if (!state.mentions.some((mention) => mention.key === heard.mention.key)) {
        state.mentions = [heard.mention, ...state.mentions].slice(0, mentionsKept);
        if (!state.mentions_dismissed.includes(heard.mention.key)) {
          await store.recordNotification(mentionNotification(heard.mention, { task }));
        }
        await writeState(state);
        pulse?.bump({ search: false });
      }
      return heard;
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
      for (const [name, run] of [['sources', scanSources], ['accounts', scanAccounts], ['overdue', scanOverdue], ['follow_up', scanFollowUps], ['retainers', scanRetainers], ['reviews', scanReviewRequests], ['mentions', scanMentions], ['digest', createDigests]]) {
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
      await updateBadges(state).catch((error) => log.error('notifications: badges:', error));
      if (now().getTime() - lastPrune > 3_600_000) {
        lastPrune = now().getTime();
        await store.pruneNotifications?.().catch(() => {});
      }
      if (recorded) pulse?.bump({ search: false });
      return { recorded, sent };
    }
  };
}
