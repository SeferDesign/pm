// Notifications (see notifications/): what happened, each person's choices, and the devices a push can reach.
const isoTime = (value) => (value ? `${String(value instanceof Date ? value.toISOString() : value).replace(' ', 'T').replace(/Z$/, '')}Z` : null);
const parse = (value) => (typeof value === 'string' ? JSON.parse(value) : value ?? {});
const cursors = ['seen_id', 'email_cursor', 'push_cursor', 'local_cursor'];

function presentNotification(row) {
  return { ...row, id: Number(row.id), user_id: row.user_id ?? null, task_id: row.task_id == null ? null : Number(row.task_id), client_id: row.client_id == null ? null : Number(row.client_id),
    project_id: row.project_id == null ? null : Number(row.project_id), data: row.data ? parse(row.data) : null, silent: Boolean(row.silent), created_at: isoTime(row.created_at) };
}

function presentSettingsRow(row) {
  if (!row) return null;
  return {
    user_id: Number(row.user_id), settings: parse(row.settings),
    seen_id: Number(row.seen_id), email_cursor: Number(row.email_cursor), push_cursor: Number(row.push_cursor), local_cursor: Number(row.local_cursor),
    last_digest_on: row.last_digest_on ? String(row.last_digest_on instanceof Date ? row.last_digest_on.toISOString() : row.last_digest_on).slice(0, 10) : null,
    delivery_error: row.delivery_error ?? null
  };
}

export const notificationsMethods = {
  /** Records something worth telling. A `key` already recorded makes it a no-op (null); otherwise the new id. */
  async recordNotification({ kind, key = null, user_id = null, title, body = null, url = null, data = null, task_id = null, client_id = null, project_id = null, silent = false }) {
    const [result] = await this.pool.query(`INSERT IGNORE INTO notifications (kind, dedupe_key, user_id, title, body, url, data, task_id, client_id, project_id, silent) VALUES (?)`,
      [[kind, key, user_id, String(title).slice(0, 255), body ? String(body).slice(0, 20_000) : null, url ? String(url).slice(0, 1024) : null, data ? JSON.stringify(data) : null, task_id, client_id, project_id, silent ? 1 : 0]]);
    return result.affectedRows ? Number(result.insertId) : null;
  },

  /** Which of these keys are already recorded. */
  async notificationKeysRecorded(keys) {
    if (!keys.length) return new Set();
    return new Set((await this.query('SELECT dedupe_key FROM notifications WHERE dedupe_key IN (?)', [keys])).map((row) => row.dedupe_key));
  },

  /** What a person can see (for everyone, or for them alone), newest first; `afterId` keeps only later ones. Silent ones are left out. */
  async listNotifications({ userId = null, afterId = 0, limit = 50 } = {}) {
    const rows = await this.query(`SELECT * FROM notifications WHERE silent = FALSE AND (user_id IS NULL OR user_id = ?) AND id > ? ORDER BY id DESC LIMIT ?`,
      [userId ?? 0, Number(afterId) || 0, Math.min(Number(limit) || 50, 200)]);
    return rows.map(presentNotification);
  },

  /** The same, oldest first: what a channel has still to send. */
  async pendingNotifications(userId, afterId, { limit = 100 } = {}) {
    const rows = await this.query(`SELECT * FROM notifications WHERE silent = FALSE AND (user_id IS NULL OR user_id = ?) AND id > ? ORDER BY id LIMIT ?`, [userId, Number(afterId) || 0, limit]);
    return rows.map(presentNotification);
  },

  async maxNotificationId() {
    const [row] = await this.query('SELECT COALESCE(MAX(id), 0) AS id FROM notifications');
    return Number(row.id);
  },

  /** Notifications older than 60 days are dropped. */
  async pruneNotifications() {
    const [result] = await this.pool.query('DELETE FROM notifications WHERE created_at < UTC_TIMESTAMP() - INTERVAL 60 DAY');
    return result.affectedRows;
  },

  async getNotificationSettings(userId) {
    const [row] = await this.query('SELECT * FROM notification_settings WHERE user_id = ?', [userId]);
    return presentSettingsRow(row);
  },

  /** Every person who has saved choices, for the delivery pass. */
  async listNotificationSettings() {
    return (await this.query('SELECT * FROM notification_settings')).map(presentSettingsRow);
  },

  /** Saves a person's choices. The first save starts every cursor at `cursor` (the newest notification), so the past is not sent. */
  async saveNotificationSettings(userId, settings, { cursor = 0, resetCursors = false } = {}) {
    await this.pool.query(`INSERT INTO notification_settings (user_id, settings, seen_id, email_cursor, push_cursor, local_cursor) VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE settings = VALUES(settings)${resetCursors ? ', email_cursor = VALUES(email_cursor), push_cursor = VALUES(push_cursor), local_cursor = VALUES(local_cursor)' : ''}`,
    [userId, JSON.stringify(settings), cursor, cursor, cursor, cursor]);
    return this.getNotificationSettings(userId);
  },

  /** `seen_id`, a cursor, `last_digest_on` or `delivery_error` for a person (they must have saved choices, or have them made first). */
  async setNotificationState(userId, fields) {
    const allowed = Object.entries(fields).filter(([name]) => [...cursors, 'last_digest_on', 'delivery_error'].includes(name));
    if (!allowed.length) return;
    await this.pool.query('UPDATE notification_settings SET ? WHERE user_id = ?', [Object.fromEntries(allowed), userId]);
  },

  /** Moves a cursor on only if nobody else has since: true when this caller is the one to send what lies between. */
  async advanceNotificationCursor(userId, field, from, to) {
    if (!cursors.includes(field)) throw new Error(`Unknown cursor ${field}`);
    const [result] = await this.pool.query(`UPDATE notification_settings SET ${field} = ? WHERE user_id = ? AND ${field} = ?`, [to, userId, from]);
    return result.affectedRows > 0;
  },

  /** Takes today's digest for a person: true once a day. */
  async claimDigest(userId, day) {
    const [result] = await this.pool.query('UPDATE notification_settings SET last_digest_on = ? WHERE user_id = ? AND (last_digest_on IS NULL OR last_digest_on < ?)', [day, userId, day]);
    return result.affectedRows > 0;
  },

  async savePushDevice(userId, { token, platform = 'ios', environment = 'production', label = null, badge = false }) {
    // A token belongs to one person: signing in as someone else on the same phone moves it. Registering again forgets what was
    // pushed to its icon, since the app has set it itself by then.
    await this.pool.query(`INSERT INTO push_devices (user_id, platform, token, environment, label, badge, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
      ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), platform = VALUES(platform), environment = VALUES(environment), label = VALUES(label), badge = VALUES(badge), badge_count = NULL, badge_sent_at = NULL, last_seen_at = UTC_TIMESTAMP()`,
    [userId, platform, token, environment, label ? String(label).slice(0, 100) : null, badge ? 1 : 0]);
  },

  async listPushDevices(userId) {
    const rows = await this.query('SELECT id, user_id, platform, token, environment, label, created_at, last_seen_at FROM push_devices WHERE user_id = ? ORDER BY id', [userId]);
    return rows.map((row) => ({ ...row, id: Number(row.id), created_at: isoTime(row.created_at), last_seen_at: isoTime(row.last_seen_at) }));
  },

  /** Everyone's iPhones and iPads that want the Needs Me count on their icon, with what each was last sent. */
  async listBadgeDevices() {
    const rows = await this.query("SELECT user_id, token, environment, badge_count, badge_sent_at FROM push_devices WHERE badge = TRUE AND platform = 'ios' ORDER BY id");
    return rows.map((row) => ({ ...row, user_id: Number(row.user_id), badge_count: row.badge_count == null ? null : Number(row.badge_count), badge_sent_at: isoTime(row.badge_sent_at) }));
  },

  async setBadgeSent(token, count, at) {
    await this.pool.query('UPDATE push_devices SET badge_count = ?, badge_sent_at = ? WHERE token = ?', [count, at.toISOString().slice(0, 19).replace('T', ' '), token]);
  },

  async deletePushDevice(token, userId = null) {
    const [result] = await this.pool.query(`DELETE FROM push_devices WHERE token = ?${userId ? ' AND user_id = ?' : ''}`, userId ? [token, userId] : [token]);
    return result.affectedRows > 0;
  }
};
