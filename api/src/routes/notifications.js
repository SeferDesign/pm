import { channels, defaultNotificationSettings, eventTypes, normalizeNotificationSettings, projectEventKeys, wantsItem } from '../notifications/settings.js';
import { savePreferences, tailnetOrigin } from '../preferences.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { fail, text } from './inputs.js';

// What the apps read and change for notifications: the inbox, each person's choices, the digest, the iPhones and iPads a push can
// reach, and what the Mac app collects to show. What is notable is decided by the server (notifications/), never here.
export function notificationsRoutes({ agentStatus, notifier, store, v1 }) {
  const needUser = (req) => req.authUserId ?? fail(409, 'Notifications are set per person: sign in (or use your own API key) rather than the shared token');

  /** Their saved choices, or the defaults for someone who has none yet. */
  async function rowFor(userId) {
    const row = await store.getNotificationSettings(userId);
    if (row) return { ...row, settings: normalizeNotificationSettings({}, row.settings) };
    return { user_id: userId, settings: { ...defaultNotificationSettings }, seen_id: 0, email_cursor: 0, push_cursor: 0, local_cursor: 0, last_digest_on: null, delivery_error: null };
  }
  // A person's first save starts everything at the newest notification, so turning a channel on never sends the past.
  const ensureRow = async (userId) => {
    if (!(await store.getNotificationSettings(userId))) await store.saveNotificationSettings(userId, defaultNotificationSettings, { cursor: await store.maxNotificationId() });
  };

  async function describe(userId) {
    const row = await rowFor(userId);
    const profile = await store.getUserProfile(userId);
    const zone = planningZone(await loadPlanning(store, userId).catch(() => ({})));
    const devices = (await store.listPushDevices(userId)).map(({ id, platform, environment, label, last_seen_at: lastSeenAt }) => ({ id, platform, environment, label, last_seen_at: lastSeenAt }));
    return {
      ...row.settings, channels, event_types: eventTypes, project_event_types: eventTypes.filter((type) => projectEventKeys.includes(type.key)), email: profile?.email ?? null, timezone: zone, devices,
      email_available: Boolean(process.env.SMTP_HOST), push_available: Boolean(notifier.delivery.sender?.configured), agent_online: (await agentStatus()).online,
      delivery_error: row.delivery_error, last_digest_on: row.last_digest_on
    };
  }

  v1.get('/notifications', async (req, res) => {
    const userId = req.authUserId ?? null;
    const row = userId ? await rowFor(userId) : null;
    const seen = row?.seen_id ?? 0;
    const settings = row?.settings;
    const all = await store.listNotifications({ userId, afterId: req.query.after, limit: req.query.limit });
    // What a person has switched off, or skipped for the project, is not shown to them either (their digest is shown when it is on).
    const shown = settings ? all.filter((item) => wantsItem(settings, item)) : all;
    const notifications = shown.map((item) => ({ id: item.id, kind: item.kind, title: item.title, body: item.body, url: item.url, task_id: item.task_id, client_id: item.client_id, project_id: item.project_id, created_at: item.created_at, unseen: item.id > seen }));
    res.json({ notifications, unseen: notifications.filter((item) => item.unseen).length, seen_id: seen, latest_id: await store.maxNotificationId() });
  });
  v1.post('/notifications/seen', async (req, res) => {
    const userId = needUser(req);
    await ensureRow(userId);
    const latest = await store.maxNotificationId();
    await store.setNotificationState(userId, { seen_id: latest });
    res.json({ unseen: 0, seen_id: latest });
  });

  v1.get('/notifications/settings', async (req, res) => res.json(await describe(needUser(req))));
  v1.patch('/notifications/settings', async (req, res) => {
    const userId = needUser(req);
    const row = await rowFor(userId);
    const input = Object.fromEntries(Object.entries(req.body || {}).filter(([name]) => name in defaultNotificationSettings));
    const settings = normalizeNotificationSettings(input, row.settings);
    const existed = Boolean(await store.getNotificationSettings(userId));
    // Turning a channel on starts from now, not from the past.
    const resetCursors = !existed || (row.settings.channel === 'neither' && settings.channel !== 'neither');
    await store.saveNotificationSettings(userId, settings, { cursor: await store.maxNotificationId(), resetCursors });
    res.json(await describe(userId));
  });

  // Sends a test now to the channels chosen, and says what happened to each.
  v1.post('/notifications/test', async (req, res) => {
    const userId = needUser(req);
    if ((await rowFor(userId)).settings.channel === 'neither') fail(409, 'Choose push, email or both first');
    res.json(await notifier.delivery.sendTest(userId));
  });

  // `make send-iphone` says a build is ready: a push whose tap opens the install prompt. `url` is where the build is served on the
  // tailnet (https on a .ts.net name).
  v1.post('/notifications/build', async (req, res) => {
    const userId = needUser(req);
    const origin = tailnetOrigin(req.body?.url);
    if (!origin) fail(400, 'url must be the https address of a build served on your tailnet (https://name.your-tailnet.ts.net)');
    // Remembered with their preferences, so the apps know where to look even when no push is wanted.
    await savePreferences(store, userId, { build_url: origin });
    if ((await rowFor(userId)).settings.channel === 'neither') fail(409, 'Choose push, email or both first');
    res.json(await notifier.delivery.sendBuild(userId, { origin, version: text(req.body?.version)?.slice(0, 40), build: text(req.body?.build)?.slice(0, 40) }));
  });

  // The morning digest: what it would say now, and sending it now.
  v1.get('/notifications/digest', async (req, res) => res.json(await notifier.previewDigest(needUser(req))));
  v1.post('/notifications/digest', async (req, res) => {
    const userId = needUser(req);
    if ((await rowFor(userId)).settings.channel === 'neither') fail(409, 'Choose push, email or both first');
    await ensureRow(userId);
    res.json(await notifier.sendDigest(userId));
  });

  // An iPhone or iPad says where to push it (the token APNs gave the app), and which APNs (a development build uses the sandbox).
  v1.post('/notifications/devices', async (req, res) => {
    const userId = needUser(req);
    const token = text(req.body?.token)?.toLowerCase();
    if (!token || !/^[0-9a-f]{32,200}$/.test(token)) fail(400, 'token must be the device token as hexadecimal');
    const environment = req.body?.environment === 'sandbox' ? 'sandbox' : 'production';
    await store.savePushDevice(userId, { token, platform: 'ios', environment, label: text(req.body?.label), badge: req.body?.badge === true });
    res.status(201).json({ registered: true, environment });
  });
  v1.delete('/notifications/devices/:token', async (req, res) => {
    const userId = needUser(req);
    res.json({ removed: await store.deletePushDevice(String(req.params.token).toLowerCase(), userId) });
  });

  // The Mac app collects what is due for the push channel and shows it as macOS notifications.
  v1.post('/notifications/local/claim', async (req, res) => {
    const userId = req.authUserId;
    res.json({ notifications: userId ? await notifier.delivery.claimLocal(userId) : [] });
  });
}
