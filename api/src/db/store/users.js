export const usersMethods = {
  async getUserByEmail(email) {
    const [rows] = await this.pool.execute(
      `SELECT id, email, COALESCE(first_name, '') AS first_name, COALESCE(last_name, '') AS last_name, encrypted_password, encrypted_otp_secret,
        encrypted_otp_secret_iv, encrypted_otp_secret_salt, consumed_timestep,
        otp_required_for_login
       FROM users WHERE email = ? LIMIT 1`,
      [email]
    );
    return rows[0];
  },

  async getUserPassword(id) {
    const [rows] = await this.pool.execute(
      'SELECT id, encrypted_password FROM users WHERE id = ? LIMIT 1',
      [id]
    );
    return rows[0];
  },

  async getPasswordResetUser(email) {
    const [rows] = await this.pool.execute('SELECT id, email FROM users WHERE email = ? LIMIT 1', [email]);
    return rows[0];
  },

  /** Everyone who can sign in, for what runs for each person (planning ahead). */
  async listUsers() {
    const [rows] = await this.pool.execute('SELECT id, email FROM users ORDER BY id');
    return rows;
  },

  async getUserProfile(id) {
    const [rows] = await this.pool.execute(
      `SELECT id, email, COALESCE(first_name, '') AS first_name, COALESCE(last_name, '') AS last_name
       FROM users WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0];
  },

  async createUserSession(userId, tokenHash, ttlSeconds, userAgent = '') {
    await this.pool.execute(
      `DELETE FROM user_sessions
       WHERE expires_at <= UTC_TIMESTAMP()
         OR revoked_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)`
    );
    const [result] = await this.pool.execute(
      `INSERT INTO user_sessions (user_id, token_hash, user_agent, expires_at)
       VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND))`,
      [userId, tokenHash, String(userAgent).slice(0, 512), ttlSeconds]
    );
    return Number(result.insertId);
  },

  async getUserSessionByTokenHash(tokenHash) {
    if (!tokenHash) return null;
    const [rows] = await this.pool.execute(
      `SELECT s.id AS session_id, u.id, u.email,
        COALESCE(u.first_name, '') AS first_name, COALESCE(u.last_name, '') AS last_name
       FROM user_sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP()
       LIMIT 1`,
      [tokenHash]
    );
    const session = rows[0];
    if (!session) return null;
    await this.pool.execute(
      `UPDATE user_sessions SET last_used_at = UTC_TIMESTAMP()
       WHERE id = ? AND (last_used_at IS NULL OR last_used_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 5 MINUTE))`,
      [session.session_id]
    );
    return { ...session, session_id: Number(session.session_id) };
  },

  async getUserSessions(userId) {
    const [rows] = await this.pool.execute(
      `SELECT id, user_agent, created_at, last_used_at, expires_at
       FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()
       ORDER BY last_used_at DESC, created_at DESC`,
      [userId]
    );
    return rows;
  },

  async revokeUserSession(userId, sessionId) {
    const [result] = await this.pool.execute(
      `UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP()
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
      [sessionId, userId]
    );
    return result.affectedRows > 0;
  },

  async revokeUserSessions(userId, exceptSessionId = null) {
    const exceptClause = exceptSessionId == null ? '' : ' AND id <> ?';
    const values = exceptSessionId == null ? [userId] : [userId, exceptSessionId];
    const [result] = await this.pool.execute(
      `UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP()
       WHERE user_id = ? AND revoked_at IS NULL${exceptClause}`,
      values
    );
    return result.affectedRows;
  },

  /** Ends every connected app (the CLI, the Apple apps, an MCP connector) of a user: its grants, and so its access and refresh tokens. */
  async revokeUserOAuthGrants(userId) {
    const [result] = await this.pool.execute('UPDATE oauth_grants SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [userId]);
    return result.affectedRows;
  },

  async updateUserProfile(id, { first_name, last_name }) {
    await this.pool.execute(
      'UPDATE users SET first_name = ?, last_name = ? WHERE id = ?',
      [first_name, last_name, id]
    );
    return this.getUserProfile(id);
  },

  async updateUserPassword(id, encryptedPassword, currentSessionId = null) {
    await this.pool.execute(
      'UPDATE users SET encrypted_password = ?, reset_password_token = NULL, reset_password_sent_at = NULL WHERE id = ?',
      [encryptedPassword, id]
    );
    await this.revokeUserSessions(id, currentSessionId);
    // A changed password also ends what a stolen refresh token could still do: connected apps sign in again.
    await this.revokeUserOAuthGrants(id);
  },

  async createPasswordReset(id, tokenDigest) {
    await this.pool.execute(
      'UPDATE users SET reset_password_token = ?, reset_password_sent_at = CURRENT_TIMESTAMP WHERE id = ?',
      [tokenDigest, id]
    );
  },

  async consumePasswordReset(tokenDigest, encryptedPassword) {
    const [users] = await this.pool.execute(
      `SELECT id FROM users WHERE reset_password_token = ?
       AND reset_password_sent_at >= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 6 HOUR) LIMIT 1`,
      [tokenDigest]
    );
    if (!users[0]) return false;
    const [result] = await this.pool.execute(
      `UPDATE users SET encrypted_password = ?, reset_password_token = NULL,
        reset_password_sent_at = NULL WHERE reset_password_token = ?
        AND reset_password_sent_at >= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 6 HOUR)`,
      [encryptedPassword, tokenDigest]
    );
    if (!result.affectedRows) return false;
    await this.revokeUserSessions(users[0].id);
    await this.revokeUserOAuthGrants(users[0].id);
    return true;
  },

  async recordUserSignIn(id, ipAddress) {
    await this.pool.execute(
      `UPDATE users SET sign_in_count = sign_in_count + 1,
        last_sign_in_at = current_sign_in_at, current_sign_in_at = CURRENT_TIMESTAMP,
        last_sign_in_ip = current_sign_in_ip, current_sign_in_ip = ? WHERE id = ?`,
      [ipAddress || null, id]
    );
  },

  async consumeUserOtp(id, timestep) {
    const [result] = await this.pool.execute(
      'UPDATE users SET consumed_timestep = ? WHERE id = ? AND (consumed_timestep IS NULL OR consumed_timestep <> ?)',
      [timestep, id, timestep]
    );
    return result.affectedRows > 0;
  },

  async getUserOtpSettings(id) {
    const [rows] = await this.pool.execute(
      `SELECT id, otp_required_for_login, encrypted_otp_secret,
        encrypted_otp_secret_iv, encrypted_otp_secret_salt, consumed_timestep
       FROM users WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0];
  },

  async saveUserOtpSecret(id, secret) {
    const [result] = await this.pool.execute(
      `UPDATE users SET encrypted_otp_secret = ?, encrypted_otp_secret_iv = ?,
        encrypted_otp_secret_salt = ?, consumed_timestep = NULL
       WHERE id = ? AND (otp_required_for_login IS NULL OR otp_required_for_login = FALSE)`,
      [secret.encrypted_otp_secret, secret.encrypted_otp_secret_iv, secret.encrypted_otp_secret_salt, id]
    );
    return result.affectedRows > 0;
  },

  async enableUserOtp(id) {
    const [result] = await this.pool.execute(
      `UPDATE users SET otp_required_for_login = TRUE
       WHERE id = ? AND encrypted_otp_secret IS NOT NULL`,
      [id]
    );
    return result.affectedRows > 0;
  },

  async disableUserOtp(id) {
    await this.pool.execute(
      `UPDATE users SET otp_required_for_login = FALSE, encrypted_otp_secret = NULL,
        encrypted_otp_secret_iv = NULL, encrypted_otp_secret_salt = NULL,
        consumed_timestep = NULL WHERE id = ?`,
      [id]
    );
  },
};
