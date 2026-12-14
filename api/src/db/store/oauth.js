// OAuth clients, authorization codes, grants and tokens. Codes and tokens are only ever stored as SHA-256 digests.
const parseJson = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
const staleClientDays = 30;

export const oauthMethods = {
  async createOAuthClient({ client_id, client_name, redirect_uris }) {
    // Registration is open, so drop clients that were registered and never approved by anyone.
    await this.pool.execute(
      `DELETE FROM oauth_clients
       WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${staleClientDays} DAY)
         AND NOT EXISTS (SELECT 1 FROM oauth_grants WHERE oauth_grants.client_id = oauth_clients.client_id)`
    );
    await this.pool.execute(
      'INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())',
      [client_id, client_name, JSON.stringify(redirect_uris)]
    );
    return this.getOAuthClient(client_id);
  },

  async getOAuthClient(clientId) {
    const [rows] = await this.pool.execute(
      'SELECT client_id, client_name, redirect_uris, created_at FROM oauth_clients WHERE client_id = ? LIMIT 1',
      [clientId]
    );
    return rows[0] && { ...rows[0], redirect_uris: parseJson(rows[0].redirect_uris) };
  },

  async createOAuthAuthorizationCode({ code_hash, client_id, user_id, redirect_uri, code_challenge, scope, resource = null, ttlSeconds }) {
    await this.pool.execute('DELETE FROM oauth_authorization_codes WHERE expires_at <= UTC_TIMESTAMP()');
    await this.pool.execute(
      `INSERT INTO oauth_authorization_codes
         (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, resource, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND))`,
      [code_hash, client_id, user_id, redirect_uri, code_challenge, scope, resource, ttlSeconds]
    );
  },

  // Returns the code's details and deletes it, so a code can be exchanged only once.
  async consumeOAuthAuthorizationCode(codeHash) {
    const [rows] = await this.pool.execute(
      `SELECT client_id, user_id, redirect_uri, code_challenge, scope, resource
       FROM oauth_authorization_codes WHERE code_hash = ? AND expires_at > UTC_TIMESTAMP() LIMIT 1`,
      [codeHash]
    );
    if (!rows[0]) return undefined;
    const [result] = await this.pool.execute('DELETE FROM oauth_authorization_codes WHERE code_hash = ?', [codeHash]);
    return result.affectedRows === 1 ? rows[0] : undefined;
  },

  async createOAuthGrant({ user_id, client_id, scope }) {
    const [result] = await this.pool.execute(
      'INSERT INTO oauth_grants (user_id, client_id, scope, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())',
      [user_id, client_id, scope]
    );
    return Number(result.insertId);
  },

  async createOAuthToken({ token_hash, grant_id, kind, ttlSeconds }) {
    await this.pool.execute('DELETE FROM oauth_tokens WHERE expires_at <= UTC_TIMESTAMP()');
    await this.pool.execute(
      `INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at)
       VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND))`,
      [token_hash, grant_id, kind, ttlSeconds]
    );
  },

  async getOAuthAccessToken(tokenHash) {
    const [rows] = await this.pool.execute(
      `SELECT g.id AS grant_id, g.user_id, g.client_id, g.scope
       FROM oauth_tokens t INNER JOIN oauth_grants g ON g.id = t.grant_id
       WHERE t.token_hash = ? AND t.kind = 'access' AND t.expires_at > UTC_TIMESTAMP() AND g.revoked_at IS NULL
       LIMIT 1`,
      [tokenHash]
    );
    const token = rows[0];
    if (!token) return undefined;
    await this.pool.execute(
      `UPDATE oauth_grants SET last_used_at = UTC_TIMESTAMP()
       WHERE id = ? AND (last_used_at IS NULL OR last_used_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 5 MINUTE))`,
      [token.grant_id]
    );
    return { ...token, grant_id: Number(token.grant_id) };
  },

  async getOAuthRefreshToken(tokenHash) {
    const [rows] = await this.pool.execute(
      `SELECT g.id AS grant_id, g.user_id, g.client_id, g.scope, t.used_at, g.revoked_at,
         TIMESTAMPDIFF(SECOND, t.used_at, UTC_TIMESTAMP()) AS used_seconds_ago
       FROM oauth_tokens t INNER JOIN oauth_grants g ON g.id = t.grant_id
       WHERE t.token_hash = ? AND t.kind = 'refresh' AND t.expires_at > UTC_TIMESTAMP()
       LIMIT 1`,
      [tokenHash]
    );
    return rows[0] && { ...rows[0], grant_id: Number(rows[0].grant_id) };
  },

  // Marks a refresh token as spent. False means it was already spent, which the caller treats as theft.
  async useOAuthRefreshToken(tokenHash) {
    const [result] = await this.pool.execute(
      'UPDATE oauth_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = ? AND used_at IS NULL',
      [tokenHash]
    );
    return result.affectedRows === 1;
  },

  // For a refresh token shown again after it was spent. When it is the last one the grant used and the grant still holds an unspent
  // one, the app never received the answer that issued that one (it was suspended, or lost signal, as the answer arrived), so the
  // unspent token is thrown away, never having reached anyone, and true says to issue a new pair. False means a token that was
  // spent before a later one was used too, which only a leak explains.
  async replaceUnreceivedOAuthRefreshToken(tokenHash, grantId) {
    const [later] = await this.pool.execute(
      `SELECT COUNT(*) AS n FROM oauth_tokens
       WHERE grant_id = ? AND kind = 'refresh' AND token_hash <> ? AND used_at IS NOT NULL
         AND used_at >= (SELECT used_at FROM (SELECT used_at FROM oauth_tokens WHERE token_hash = ?) AS spent)`,
      [grantId, tokenHash, tokenHash]
    );
    if (Number(later[0].n) > 0) return false;
    const [result] = await this.pool.execute(
      `DELETE FROM oauth_tokens WHERE grant_id = ? AND kind = 'refresh' AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()`,
      [grantId]
    );
    return result.affectedRows > 0;
  },

  async getOAuthGrantsByUser(userId) {
    const [rows] = await this.pool.execute(
      `SELECT g.id, g.client_id, c.client_name, g.scope, g.created_at, g.last_used_at
       FROM oauth_grants g INNER JOIN oauth_clients c ON c.client_id = g.client_id
       WHERE g.user_id = ? AND g.revoked_at IS NULL
       ORDER BY g.id DESC`,
      [userId]
    );
    return rows.map((row) => ({ ...row, id: Number(row.id) }));
  },

  async revokeOAuthGrant(userId, id) {
    const [result] = await this.pool.execute(
      'UPDATE oauth_grants SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
      [id, userId]
    );
    return result.affectedRows > 0;
  },

  async revokeOAuthGrantById(id) {
    const [result] = await this.pool.execute(
      'UPDATE oauth_grants SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND revoked_at IS NULL',
      [id]
    );
    return result.affectedRows > 0;
  },

  async revokeOAuthGrantByToken(tokenHash) {
    const [result] = await this.pool.execute(
      `UPDATE oauth_grants g INNER JOIN oauth_tokens t ON t.grant_id = g.id
       SET g.revoked_at = UTC_TIMESTAMP() WHERE t.token_hash = ? AND g.revoked_at IS NULL`,
      [tokenHash]
    );
    return result.affectedRows > 0;
  },

  async createOAuthDeviceCode({ device_code_hash, user_code, client_id, scope, ttlSeconds }) {
    await this.pool.execute('DELETE FROM oauth_device_codes WHERE expires_at <= UTC_TIMESTAMP()');
    await this.pool.execute(
      `INSERT INTO oauth_device_codes (device_code_hash, user_code, client_id, scope, expires_at)
       VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND))`,
      [device_code_hash, user_code, client_id, scope, ttlSeconds]
    );
  },

  async getOAuthDeviceCodeByUserCode(userCode) {
    const [rows] = await this.pool.execute(
      `SELECT user_code, client_id, scope, status FROM oauth_device_codes
       WHERE user_code = ? AND expires_at > UTC_TIMESTAMP() LIMIT 1`,
      [userCode]
    );
    return rows[0];
  },

  // Records the person's answer. False when the code is unknown, expired, or already answered.
  async decideOAuthDeviceCode(userCode, { user_id, approved, granted_scope }) {
    const [result] = await this.pool.execute(
      `UPDATE oauth_device_codes SET status = ?, user_id = ?, granted_scope = ?
       WHERE user_code = ? AND status = 'pending' AND expires_at > UTC_TIMESTAMP()`,
      [approved ? 'approved' : 'denied', user_id, approved ? granted_scope : null, userCode]
    );
    return result.affectedRows === 1;
  },

  // What the polling program is told. `seconds_since_poll` is null the first time; polling stamps the code.
  async pollOAuthDeviceCode(deviceCodeHash) {
    const [rows] = await this.pool.execute(
      `SELECT client_id, status, user_id, granted_scope,
         TIMESTAMPDIFF(SECOND, last_polled_at, UTC_TIMESTAMP()) AS seconds_since_poll
       FROM oauth_device_codes WHERE device_code_hash = ? AND expires_at > UTC_TIMESTAMP() LIMIT 1`,
      [deviceCodeHash]
    );
    if (!rows[0]) return undefined;
    await this.pool.execute('UPDATE oauth_device_codes SET last_polled_at = UTC_TIMESTAMP() WHERE device_code_hash = ?', [deviceCodeHash]);
    return rows[0];
  },

  // Removes a code once its tokens are issued or it was denied. False if someone else got there first.
  async consumeOAuthDeviceCode(deviceCodeHash) {
    const [result] = await this.pool.execute(
      "DELETE FROM oauth_device_codes WHERE device_code_hash = ? AND status <> 'pending'",
      [deviceCodeHash]
    );
    return result.affectedRows === 1;
  }
};
