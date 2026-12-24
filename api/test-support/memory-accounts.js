// In-memory accounts for the API tests: users, sessions, API keys, passkeys and OAuth, behaving like the MySQL store
// (api/src/db/store/users.js, credentials.js, oauth.js). `MemoryStore` mixes these in.
export function createAccountsMemory() {
  const users = [];
  const userSessions = [];
  const apiKeys = [];
  const oauthClients = [];
  const oauthCodes = [];
  const oauthGrants = [];
  const oauthTokens = [];
  const oauthDeviceCodes = [];
  const passkeys = [];
  const passkeyChallenges = new Map();
  return {
    users,
    userSessions,
    oauthTokens,
    oauthDeviceCodes,
    async getUserByEmail(email) {
      return users.find((user) => user.email.toLowerCase() === email.toLowerCase());
    },
    async listUsers() {
      return users.map((user) => ({ id: user.id, email: user.email }));
    },
    async getPasswordResetUser(email) {
      const user = await this.getUserByEmail(email);
      return user ? { id: user.id, email: user.email } : undefined;
    },
    async getUserPassword(id) {
      const user = users.find((item) => item.id === Number(id));
      return user ? { id: user.id, encrypted_password: user.encrypted_password } : undefined;
    },
    async getUserProfile(id) {
      const user = users.find((item) => item.id === Number(id));
      return user ? {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      } : undefined;
    },
    async createUserSession(userId, tokenHash, ttlSeconds, userAgent = '') {
      const session = {
        id: Math.max(0, ...userSessions.map((item) => item.id)) + 1,
        user_id: Number(userId),
        token_hash: tokenHash,
        user_agent: String(userAgent).slice(0, 512),
        created_at: new Date().toISOString(),
        last_used_at: null,
        expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
        revoked_at: null
      };
      userSessions.push(session);
      return session.id;
    },
    async getUserSessionByTokenHash(tokenHash) {
      const session = userSessions.find((item) => item.token_hash === tokenHash &&
        !item.revoked_at && new Date(item.expires_at).getTime() > Date.now());
      const user = session && users.find((item) => item.id === session.user_id);
      if (!session || !user) return null;
      session.last_used_at = new Date().toISOString();
      return {
        session_id: session.id,
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      };
    },
    async getUserSessions(userId) {
      return userSessions
        .filter((item) => item.user_id === Number(userId) && !item.revoked_at && new Date(item.expires_at).getTime() > Date.now())
        .sort((left, right) => String(right.last_used_at || right.created_at).localeCompare(String(left.last_used_at || left.created_at)))
        .map(({ id, user_agent, created_at, last_used_at, expires_at }) => ({ id, user_agent, created_at, last_used_at, expires_at }));
    },
    async revokeUserSession(userId, sessionId) {
      const session = userSessions.find((item) => item.id === Number(sessionId) && item.user_id === Number(userId) && !item.revoked_at);
      if (!session) return false;
      session.revoked_at = new Date().toISOString();
      return true;
    },
    async revokeUserSessions(userId, exceptSessionId = null) {
      let revoked = 0;
      for (const session of userSessions) {
        if (session.user_id !== Number(userId) || session.revoked_at ||
            (exceptSessionId != null && session.id === Number(exceptSessionId))) continue;
        session.revoked_at = new Date().toISOString();
        revoked += 1;
      }
      return revoked;
    },
    async revokeUserOAuthGrants(userId) {
      let revoked = 0;
      for (const grant of oauthGrants) {
        if (grant.user_id !== Number(userId) || grant.revoked_at) continue;
        grant.revoked_at = new Date().toISOString();
        revoked += 1;
      }
      return revoked;
    },
    async updateUserProfile(id, { first_name, last_name }) {
      const user = users.find((item) => item.id === Number(id));
      if (!user) return undefined;
      user.first_name = first_name;
      user.last_name = last_name;
      return {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      };
    },
    async updateUserPassword(id, encryptedPassword, currentSessionId = null) {
      const user = users.find((item) => item.id === Number(id));
      if (user) Object.assign(user, { encrypted_password: encryptedPassword, reset_password_token: null, reset_password_sent_at: null });
      await this.revokeUserSessions(id, currentSessionId);
      await this.revokeUserOAuthGrants(id);
    },
    async createPasswordReset(id, tokenDigest) {
      const user = users.find((item) => item.id === Number(id));
      if (user) Object.assign(user, { reset_password_token: tokenDigest, reset_password_sent_at: new Date() });
    },
    async consumePasswordReset(tokenDigest, encryptedPassword) {
      const user = users.find((item) => item.reset_password_token === tokenDigest);
      if (!user || !user.reset_password_sent_at || Date.now() - new Date(user.reset_password_sent_at).getTime() > 6 * 60 * 60 * 1000) return false;
      Object.assign(user, { encrypted_password: encryptedPassword, reset_password_token: null, reset_password_sent_at: null });
      await this.revokeUserSessions(user.id);
      await this.revokeUserOAuthGrants(user.id);
      return true;
    },
    async recordUserSignIn() {},
    async consumeUserOtp(id, timestep) {
      const user = users.find((item) => item.id === Number(id));
      if (!user || Number(user.consumed_timestep) === timestep) return false;
      user.consumed_timestep = timestep;
      return true;
    },
    async getUserOtpSettings(id) {
      const user = users.find((item) => item.id === Number(id));
      return user ? {
        id: user.id,
        otp_required_for_login: user.otp_required_for_login,
        encrypted_otp_secret: user.encrypted_otp_secret,
        encrypted_otp_secret_iv: user.encrypted_otp_secret_iv,
        encrypted_otp_secret_salt: user.encrypted_otp_secret_salt,
        consumed_timestep: user.consumed_timestep
      } : undefined;
    },
    async saveUserOtpSecret(id, secret) {
      const user = users.find((item) => item.id === Number(id));
      if (!user || user.otp_required_for_login) return false;
      Object.assign(user, secret, { consumed_timestep: null });
      return true;
    },
    async enableUserOtp(id) {
      const user = users.find((item) => item.id === Number(id));
      if (!user || !user.encrypted_otp_secret) return false;
      user.otp_required_for_login = true;
      return true;
    },
    async disableUserOtp(id) {
      const user = users.find((item) => item.id === Number(id));
      if (user) Object.assign(user, {
        otp_required_for_login: false,
        encrypted_otp_secret: null,
        encrypted_otp_secret_iv: null,
        encrypted_otp_secret_salt: null,
        consumed_timestep: null
      });
    },
    async getPasskeysByUser(userId) {
      return passkeys.filter((passkey) => passkey.user_id === Number(userId)).map(({ id, name, created_at }) => ({ id, name, created_at }));
    },
    async getPasskeyCredentialsByUser(userId) {
      return passkeys.filter((passkey) => passkey.user_id === Number(userId));
    },
    async getPasskeyByCredentialId(credentialId) {
      return passkeys.find((passkey) => passkey.credential_id === credentialId);
    },
    async createPasskeyChallenge(challenge) {
      passkeyChallenges.set(challenge.challenge_id, {
        ...challenge,
        user_id: challenge.user_id ?? null,
        expires_at: Date.now() + 5 * 60 * 1000
      });
    },
    async consumePasskeyChallenge(challengeId, purpose, userId = null) {
      const challenge = passkeyChallenges.get(challengeId);
      if (!challenge || challenge.purpose !== purpose || challenge.user_id !== userId || challenge.expires_at <= Date.now()) return undefined;
      passkeyChallenges.delete(challengeId);
      return challenge;
    },
    async createPasskey(userId, passkey) {
      if (passkeys.some((item) => item.credential_id === passkey.credential_id)) {
        const error = new Error('Duplicate passkey');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      const created = {
        id: Math.max(0, ...passkeys.map((item) => item.id)) + 1,
        user_id: Number(userId),
        ...passkey,
        created_at: new Date().toISOString()
      };
      passkeys.push(created);
      return { id: created.id, name: created.name, created_at: created.created_at };
    },
    async updatePasskeyCounter(credentialId, counter) {
      const passkey = passkeys.find((item) => item.credential_id === credentialId);
      if (passkey) passkey.counter = counter;
    },
    async deletePasskey(userId, id) {
      const index = passkeys.findIndex((passkey) => passkey.id === Number(id) && passkey.user_id === Number(userId));
      if (index < 0) return false;
      passkeys.splice(index, 1);
      return true;
    },
    async getApiKeysByUser(userId) {
      return apiKeys
        .filter((key) => key.user_id === Number(userId))
        .sort((left, right) => right.id - left.id);
    },
    async createApiKey(userId, input) {
      if (apiKeys.some((item) => item.key === input.key)) {
        const error = new Error('Duplicate entry');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      const now = new Date().toISOString();
      const apiKey = {
        id: Math.max(0, ...apiKeys.map((item) => item.id)) + 1,
        user_id: Number(userId),
        label: input.label,
        key: input.key,
        scope: input.scope ?? 'read write email run',
        last_used_at: null,
        created_at: now,
        updated_at: now
      };
      apiKeys.push(apiKey);
      return apiKey;
    },
    async updateApiKey(userId, id, updates) {
      const apiKey = apiKeys.find((item) => item.id === Number(id) && item.user_id === Number(userId));
      if (!apiKey) return undefined;
      const nextKeyValue = updates.key === undefined ? apiKey.key : updates.key;
      if (nextKeyValue !== apiKey.key && apiKeys.some((item) => item.key === nextKeyValue)) {
        const error = new Error('Duplicate entry');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      Object.assign(apiKey, {
        ...(updates.label === undefined ? {} : { label: updates.label }),
        ...(updates.key === undefined ? {} : { key: updates.key }),
        ...(updates.scope === undefined ? {} : { scope: updates.scope }),
        updated_at: new Date().toISOString()
      });
      return apiKey;
    },
    async deleteApiKey(userId, id) {
      const index = apiKeys.findIndex((item) => item.id === Number(id) && item.user_id === Number(userId));
      if (index === -1) return false;
      apiKeys.splice(index, 1);
      return true;
    },
    async touchApiKeyLastUsed(key) {
      const apiKey = apiKeys.find((item) => item.key === key);
      if (!apiKey) return undefined;
      apiKey.last_used_at = new Date().toISOString();
      apiKey.updated_at = new Date().toISOString();
      return { scope: apiKey.scope, user_id: apiKey.user_id };
    },
    async createOAuthClient(input) {
      const client = { ...input, created_at: new Date().toISOString() };
      oauthClients.push(client);
      return client;
    },
    async getOAuthClient(clientId) {
      return oauthClients.find((client) => client.client_id === clientId);
    },
    async createOAuthAuthorizationCode({ ttlSeconds, ...code }) {
      oauthCodes.push({ ...code, resource: code.resource ?? null, expires_at: Date.now() + ttlSeconds * 1000 });
    },
    async consumeOAuthAuthorizationCode(codeHash) {
      const index = oauthCodes.findIndex((code) => code.code_hash === codeHash && code.expires_at > Date.now());
      if (index < 0) return undefined;
      const [{ code_hash: removed, expires_at: expired, ...code }] = oauthCodes.splice(index, 1);
      return code;
    },
    async createOAuthGrant({ user_id, client_id, scope }) {
      const grant = {
        id: Math.max(0, ...oauthGrants.map((item) => item.id)) + 1,
        user_id: Number(user_id),
        client_id,
        scope,
        created_at: new Date().toISOString(),
        last_used_at: null,
        revoked_at: null
      };
      oauthGrants.push(grant);
      return grant.id;
    },
    async createOAuthToken({ token_hash, grant_id, kind, ttlSeconds }) {
      oauthTokens.push({ token_hash, grant_id, kind, expires_at: Date.now() + ttlSeconds * 1000, used_at: null });
    },
    async getOAuthAccessToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash && item.kind === 'access' && item.expires_at > Date.now());
      const grant = token && oauthGrants.find((item) => item.id === token.grant_id && !item.revoked_at);
      if (!grant) return undefined;
      grant.last_used_at = new Date().toISOString();
      return { grant_id: grant.id, user_id: grant.user_id, client_id: grant.client_id, scope: grant.scope };
    },
    async getOAuthRefreshToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash && item.kind === 'refresh' && item.expires_at > Date.now());
      const grant = token && oauthGrants.find((item) => item.id === token.grant_id);
      return grant && {
        grant_id: grant.id,
        user_id: grant.user_id,
        client_id: grant.client_id,
        scope: grant.scope,
        used_at: token.used_at,
        used_seconds_ago: token.used_at ? Math.floor((Date.now() - Date.parse(token.used_at)) / 1000) : null,
        revoked_at: grant.revoked_at
      };
    },
    async useOAuthRefreshToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash && item.used_at === null);
      if (!token) return false;
      token.used_at = new Date().toISOString();
      return true;
    },
    async replaceUnreceivedOAuthRefreshToken(tokenHash, grantId) {
      const spent = oauthTokens.find((item) => item.token_hash === tokenHash);
      const refresh = oauthTokens.filter((item) => item.grant_id === grantId && item.kind === 'refresh');
      if (refresh.some((item) => item !== spent && item.used_at !== null && Date.parse(item.used_at) >= Date.parse(spent.used_at))) return false;
      const unspent = refresh.filter((item) => item.used_at === null && item.expires_at > Date.now());
      for (const token of unspent) oauthTokens.splice(oauthTokens.indexOf(token), 1);
      return unspent.length > 0;
    },
    async getOAuthGrantsByUser(userId) {
      return oauthGrants
        .filter((grant) => grant.user_id === Number(userId) && !grant.revoked_at)
        .map((grant) => ({
          id: grant.id,
          client_id: grant.client_id,
          client_name: oauthClients.find((client) => client.client_id === grant.client_id)?.client_name,
          scope: grant.scope,
          created_at: grant.created_at,
          last_used_at: grant.last_used_at
        }))
        .sort((left, right) => right.id - left.id);
    },
    async revokeOAuthGrant(userId, id) {
      const grant = oauthGrants.find((item) => item.id === Number(id) && item.user_id === Number(userId) && !item.revoked_at);
      if (!grant) return false;
      grant.revoked_at = new Date().toISOString();
      return true;
    },
    async revokeOAuthGrantById(id) {
      const grant = oauthGrants.find((item) => item.id === Number(id) && !item.revoked_at);
      if (!grant) return false;
      grant.revoked_at = new Date().toISOString();
      return true;
    },
    async revokeOAuthGrantByToken(tokenHash) {
      const token = oauthTokens.find((item) => item.token_hash === tokenHash);
      return token ? this.revokeOAuthGrantById(token.grant_id) : false;
    },
    async createOAuthDeviceCode({ ttlSeconds, ...code }) {
      if (oauthDeviceCodes.some((item) => item.user_code === code.user_code)) {
        const error = new Error('Duplicate entry');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      oauthDeviceCodes.push({ ...code, status: 'pending', user_id: null, granted_scope: null, expires_at: Date.now() + ttlSeconds * 1000, last_polled_at: null });
    },
    async getOAuthDeviceCodeByUserCode(userCode) {
      const code = oauthDeviceCodes.find((item) => item.user_code === userCode && item.expires_at > Date.now());
      return code && { user_code: code.user_code, client_id: code.client_id, scope: code.scope, status: code.status };
    },
    async decideOAuthDeviceCode(userCode, { user_id, approved, granted_scope }) {
      const code = oauthDeviceCodes.find((item) => item.user_code === userCode && item.status === 'pending' && item.expires_at > Date.now());
      if (!code) return false;
      Object.assign(code, { status: approved ? 'approved' : 'denied', user_id, granted_scope: approved ? granted_scope : null });
      return true;
    },
    async pollOAuthDeviceCode(deviceCodeHash) {
      const code = oauthDeviceCodes.find((item) => item.device_code_hash === deviceCodeHash && item.expires_at > Date.now());
      if (!code) return undefined;
      const secondsSincePoll = code.last_polled_at === null ? null : Math.floor((Date.now() - code.last_polled_at) / 1000);
      code.last_polled_at = Date.now();
      return { client_id: code.client_id, status: code.status, user_id: code.user_id, granted_scope: code.granted_scope, seconds_since_poll: secondsSincePoll };
    },
    async consumeOAuthDeviceCode(deviceCodeHash) {
      const index = oauthDeviceCodes.findIndex((item) => item.device_code_hash === deviceCodeHash && item.status !== 'pending');
      if (index < 0) return false;
      oauthDeviceCodes.splice(index, 1);
      return true;
    }
  };
}
