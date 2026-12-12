import { isoTime } from './shared.js';

// Calendars: part of the flat MySqlStore API (see ../store.js).
export const calendarsMethods = {
  /** Every Google calendar of every connected account, with the account's login. */
  async listCalendars() {
    return (await this.query(`SELECT c.*, a.login AS account_login FROM calendars c JOIN accounts a ON a.id = c.account_id ORDER BY a.id, c.is_primary DESC, c.name`))
      .map((row) => ({ ...row, is_primary: Boolean(row.is_primary), include_busy: Boolean(row.include_busy), synced_at: isoTime(row.synced_at) }));
  },

  /** Brings an account's calendar list up to date, keeping the include choice of those already known; others are dropped. */
  async syncCalendars(accountId, items) {
    for (const item of items) {
      await this.pool.query(`INSERT INTO calendars (account_id, google_id, name, color, access_role, is_primary, include_busy, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
        ON DUPLICATE KEY UPDATE name = VALUES(name), color = VALUES(color), access_role = VALUES(access_role), is_primary = VALUES(is_primary), synced_at = UTC_TIMESTAMP()`,
      [accountId, item.google_id, String(item.name).slice(0, 255), item.color || null, item.access_role, Boolean(item.is_primary), item.include_busy]);
    }
    const keep = items.map((item) => item.google_id);
    if (keep.length) await this.pool.query('DELETE FROM calendars WHERE account_id = ? AND google_id NOT IN (?)', [accountId, keep]);
    else await this.pool.query('DELETE FROM calendars WHERE account_id = ?', [accountId]);
  },

  async updateCalendar(id, { include_busy }) {
    await this.pool.query('UPDATE calendars SET include_busy = ? WHERE id = ?', [Boolean(include_busy), id]);
    return (await this.listCalendars()).find((calendar) => calendar.id === Number(id)) ?? null;
  },
};
