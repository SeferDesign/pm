import { accountColumns, sqlTime, presentAccount, pick } from './shared.js';

// Accounts: part of the flat MySqlStore API (see ../store.js).
export const accountsMethods = {
  /** Connected accounts, oldest first. Tokens only when asked for (the sync), never in API responses. */
  async listAccounts({ provider, withTokens = false } = {}) {
    const rows = await this.query(`SELECT ${accountColumns}${withTokens ? ', token_encrypted, refresh_token_encrypted, oauth_client_id' : ''} FROM accounts
      ${provider ? 'WHERE provider = ?' : ''} ORDER BY provider, id`, provider ? [provider] : []);
    return rows.map(presentAccount);
  },

  async getAccount(id) {
    const [row] = await this.query(`SELECT ${accountColumns} FROM accounts WHERE id = ?`, [id]);
    return presentAccount(row);
  },

  /** An account of a provider by id or login. */
  async findAccount(provider, ref) {
    const [row] = await this.query(`SELECT ${accountColumns} FROM accounts WHERE provider = ? AND (id = ? OR login = ?) LIMIT 1`,
      [provider, /^\d+$/.test(String(ref)) ? Number(ref) : -1, String(ref)]);
    return presentAccount(row);
  },

  /**
   * Adds an account, or refreshes it (new token, name, picture) when the same person signs in again. A sign-in just worked, so
   * the account counts as working and is switched on again: that is how a disabled or broken account is reconnected.
   */
  async saveAccount(account) {
    const row = {
      ...pick(account, ['provider', 'external_id', 'login', 'name', 'avatar_url', 'scopes', 'token_encrypted', 'refresh_token_encrypted', 'token_expires_at', 'oauth_client_id']),
      disabled_at: null, status: 'ok', status_message: null, checked_at: sqlTime()
    };
    const updates = Object.keys(row).filter((column) => !['provider', 'external_id'].includes(column)).map((column) => `${column} = VALUES(${column})`).join(', ');
    await this.pool.query(`INSERT INTO accounts (${Object.keys(row).join(', ')}) VALUES (?) ON DUPLICATE KEY UPDATE ${updates}`, [Object.values(row)]);
    const [saved] = await this.query(`SELECT ${accountColumns} FROM accounts WHERE provider = ? AND external_id = ?`, [row.provider, row.external_id]);
    return presentAccount(saved);
  },

  /** A renewed token (Linear): the new access token, its refresh token and when it expires. */
  async updateAccountTokens(id, { token_encrypted, refresh_token_encrypted, token_expires_at }) {
    await this.pool.query('UPDATE accounts SET token_encrypted = ?, refresh_token_encrypted = ?, token_expires_at = ? WHERE id = ?',
      [token_encrypted, refresh_token_encrypted, token_expires_at, id]);
  },

  /** Switches an account off (pm stops using it, but keeps it) or on. */
  async setAccountDisabled(id, disabled) {
    await this.pool.query('UPDATE accounts SET disabled_at = ? WHERE id = ?', [disabled ? sqlTime() : null, id]);
  },

  /** What the last test of an account's token found: 'ok' or 'needs_reconnect', and why. */
  async setAccountStatus(id, status, message = null) {
    await this.pool.query('UPDATE accounts SET status = ?, status_message = ?, checked_at = ? WHERE id = ?', [status, message ? String(message).slice(0, 500) : null, sqlTime(), id]);
  },

  async deleteAccount(id) {
    const [result] = await this.pool.query('DELETE FROM accounts WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async getSetting(name) {
    const [row] = await this.query('SELECT value FROM settings WHERE name = ?', [name]);
    return row?.value ?? null;
  },

  async setSetting(name, value) {
    await this.pool.query('INSERT INTO settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [name, value]);
  },
};
