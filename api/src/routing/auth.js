import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse
} from '@simplewebauthn/server';
import { sendPasswordResetEmail } from '../email/password-reset-mailer.js';
import {
  createSessionToken,
  encryptOtpSecretForStorage,
  generateOtpSecret,
  hashSessionToken,
  isOtpEnabled,
  SESSION_TTL_SECONDS,
  validOtpTimestep,
  verifyAndConsumeOtp
} from '../auth/session.js';
import { hasText, parseId } from './validation.js';
import { normalizeScope } from './oauth/routes.js';

const invalidCredentials = { error: 'Invalid email, password, or two-factor code' };

const resetRequestMessage = { message: 'If an account exists for that email, password reset instructions will be sent.' };
const passwordResetTtlHours = 6;
const ipv4Pattern = /^\d+\.\d+\.\d+\.\d+$/;

function normalizeCookieDomain(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === 'localhost' || ipv4Pattern.test(trimmed)) return '';
  return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
}

function inferCookieDomain(hostname) {
  if (typeof hostname !== 'string') return '';
  const lower = hostname.toLowerCase();
  if (!lower || lower === 'localhost' || ipv4Pattern.test(lower)) return '';
  const labels = lower.split('.').filter(Boolean);
  if (labels.length < 2) return '';
  return `.${labels.slice(-2).join('.')}`;
}

function cookieOptions(req, maxAgeSeconds, sessionCookieDomain) {
  const forwardedProto = req.get('x-forwarded-proto') || '';
  const secure = forwardedProto.split(',').map((value) => value.trim()).includes('https') || req.secure;
  const domain = normalizeCookieDomain(sessionCookieDomain) || inferCookieDomain(req.hostname);
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(0, Number(maxAgeSeconds) || 0) * 1000,
    ...(domain ? { domain } : {})
  };
}

export function createAuthRouter(store, {
  otpSecretEncryptionKey,
  sessionCookieDomain,
  sendResetEmail = sendPasswordResetEmail,
  publicAppUrl,
  webAuthn = {}
} = {}) {
  const router = Router();
  const webAuthnApi = {
    generateAuthenticationOptions,
    generateRegistrationOptions,
    verifyAuthenticationResponse,
    verifyRegistrationResponse,
    ...webAuthn
  };

  const relyingParty = (() => {
    if (!publicAppUrl) return null;
    try {
      const appUrl = new URL(publicAppUrl);
      const isLocal = ['localhost', '127.0.0.1'].includes(appUrl.hostname);
      if ((appUrl.protocol !== 'https:' && !(isLocal && appUrl.protocol === 'http:')) || appUrl.username || appUrl.password) return null;
      return { id: appUrl.hostname, origin: appUrl.origin };
    } catch {
      return null;
    }
  })();

  function passkeyName(value) {
    return typeof value === 'string' && value.trim()
      ? value.trim().slice(0, 255)
      : 'Passkey';
  }

  async function establishSession(req, res, user) {
    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    const [sessionId] = await Promise.all([
      store.createUserSession(
        user.id,
        tokenHash,
        SESSION_TTL_SECONDS,
        req.get('user-agent') || ''
      ),
      store.recordUserSignIn(user.id, req.ip)
    ]);
    res.cookie('pm_session', token, cookieOptions(req, SESSION_TTL_SECONDS, sessionCookieDomain));
    return res.json({
      access_token: token,
      session_id: sessionId,
      user: {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      }
    });
  }

  function normalizeProfileName(value) {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, 255);
  }

  function requireUser(req, res) {
    if (req.authUser) return true;
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }

  async function securitySettings(userId) {
    const [settings, passkeys] = await Promise.all([
      store.getUserOtpSettings(userId),
      store.getPasskeysByUser(userId)
    ]);
    if (!settings) return null;
    return {
      otp_enabled: isOtpEnabled(settings),
      otp_configured: Boolean(settings.encrypted_otp_secret),
      passkeys
    };
  }

  function normalizeApiKeyInput(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function normalizeApiKeyLabel(value) {
    return normalizeApiKeyInput(value).slice(0, 255);
  }

  function normalizeApiKeyValue(value) {
    return normalizeApiKeyInput(value).slice(0, 255);
  }

  router.post('/login', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || email.length > 255 || !password || password.length > 1024) {
      return res.status(401).json(invalidCredentials);
    }

    const user = await store.getUserByEmail(email);
    let passwordMatches = false;
    if (user?.encrypted_password) {
      try {
        passwordMatches = await bcrypt.compare(password, user.encrypted_password);
      } catch {
        passwordMatches = false;
      }
    }
    if (!passwordMatches || !(await verifyAndConsumeOtp(user, req.body.otp_attempt, store, otpSecretEncryptionKey))) {
      return res.status(401).json(invalidCredentials);
    }

    return establishSession(req, res, user);
  });

  router.post('/passkeys/authentication/options', async (req, res) => {
    const rp = relyingParty;
    if (!rp) return res.status(503).json({ error: 'Passkey sign-in is not configured' });
    const options = await webAuthnApi.generateAuthenticationOptions({
      rpID: rp.id,
      userVerification: 'required'
    });
    const challengeId = randomBytes(32).toString('base64url');
    await store.createPasskeyChallenge({
      challenge_id: challengeId,
      challenge: options.challenge,
      purpose: 'authentication'
    });
    return res.json({ challenge_id: challengeId, publicKey: options });
  });

  router.post('/passkeys/authentication/verify', async (req, res) => {
    const rp = relyingParty;
    const challengeId = req.body?.challenge_id;
    const response = req.body?.credential;
    if (!rp || typeof challengeId !== 'string' || typeof response?.id !== 'string') {
      return res.status(401).json(invalidCredentials);
    }
    const [challenge, credential] = await Promise.all([
      store.consumePasskeyChallenge(challengeId, 'authentication'),
      store.getPasskeyByCredentialId(response.id)
    ]);
    if (!challenge || !credential) return res.status(401).json(invalidCredentials);
    let verification;
    try {
      verification = await webAuthnApi.verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.id,
        credential: {
          id: credential.credential_id,
          publicKey: credential.public_key,
          counter: credential.counter,
          transports: credential.transports || []
        },
        requireUserVerification: true
      });
    } catch {
      return res.status(401).json(invalidCredentials);
    }
    if (!verification.verified) return res.status(401).json(invalidCredentials);
    const [, user] = await Promise.all([
      store.updatePasskeyCounter(response.id, verification.authenticationInfo.newCounter),
      store.getUserProfile(credential.user_id)
    ]);
    if (!user) return res.status(401).json(invalidCredentials);
    return establishSession(req, res, user);
  });

  router.post('/passkeys/registration/options', async (req, res) => {
    if (!requireUser(req, res)) return;
    const rp = relyingParty;
    if (!rp) return res.status(503).json({ error: 'Passkey enrollment is not configured' });
    const user = await store.getUserProfile(req.authUser.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const existing = await store.getPasskeyCredentialsByUser(user.id);
    const options = await webAuthnApi.generateRegistrationOptions({
      rpName: 'pm',
      rpID: rp.id,
      userID: Buffer.from(String(user.id)),
      userName: user.email,
      userDisplayName: `${user.first_name} ${user.last_name}`.trim() || user.email,
      attestationType: 'none',
      excludeCredentials: existing.map((credential) => ({
        id: credential.credential_id,
        ...(credential.transports?.length ? { transports: credential.transports } : {})
      })),
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required'
      }
    });
    const challengeId = randomBytes(32).toString('base64url');
    await store.createPasskeyChallenge({
      challenge_id: challengeId,
      challenge: options.challenge,
      purpose: 'registration',
      user_id: user.id
    });
    return res.json({ challenge_id: challengeId, publicKey: options });
  });

  router.post('/passkeys/registration/verify', async (req, res) => {
    if (!requireUser(req, res)) return;
    const rp = relyingParty;
    const challengeId = req.body?.challenge_id;
    const response = req.body?.credential;
    if (!rp || typeof challengeId !== 'string' || !response || typeof response !== 'object') {
      return res.status(400).json({ error: 'Passkey registration response is invalid' });
    }
    const challenge = await store.consumePasskeyChallenge(challengeId, 'registration', req.authUser.id);
    if (!challenge) return res.status(400).json({ error: 'Passkey registration expired. Please try again.' });
    let verification;
    try {
      verification = await webAuthnApi.verifyRegistrationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.id,
        requireUserVerification: true
      });
    } catch {
      return res.status(400).json({ error: 'Passkey could not be verified' });
    }
    if (!verification.verified) return res.status(400).json({ error: 'Passkey could not be verified' });
    const credential = verification.registrationInfo.credential;
    try {
      const created = await store.createPasskey(req.authUser.id, {
        credential_id: credential.id,
        public_key: Buffer.from(credential.publicKey),
        counter: credential.counter,
        transports: response.response?.transports || [],
        name: passkeyName(req.body?.name)
      });
      return res.status(201).json(created);
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This passkey is already registered' });
      throw error;
    }
  });

  router.delete('/passkeys/:id', async (req, res) => {
    if (!requireUser(req, res)) return;
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Passkey id must be a positive integer' });
    if (!await store.deletePasskey(req.authUser.id, id)) return res.status(404).json({ error: 'Passkey not found' });
    return res.sendStatus(204);
  });

  router.post('/logout', async (req, res) => {
    if (!requireUser(req, res)) return;
    await store.revokeUserSession(req.authUser.id, req.authSessionId);
    res.clearCookie('pm_session', cookieOptions(req, 0, sessionCookieDomain));
    return res.status(204).end();
  });

  router.post('/password-reset', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email && email.length <= 255) {
      const user = await store.getPasswordResetUser(email);
      if (user) {
        const token = randomBytes(32).toString('base64url');
        const tokenDigest = createHash('sha256').update(token).digest('hex');
        await store.createPasswordReset(user.id, tokenDigest);
        try {
          await sendResetEmail({ email: user.email, token, expiresInHours: passwordResetTtlHours });
        } catch (error) {
          console.error('Password reset email delivery failed:', error.message);
        }
      }
    }
    return res.status(202).json(resetRequestMessage);
  });

  router.post('/password-reset/confirm', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (token.length < 32 || token.length > 128 || password.length < 8 || password.length > 1024) {
      return res.status(400).json({ error: 'Use a valid reset link and a password with at least 8 characters.' });
    }

    const tokenDigest = createHash('sha256').update(token).digest('hex');
    const encryptedPassword = await bcrypt.hash(password, 10);
    if (!await store.consumePasswordReset(tokenDigest, encryptedPassword)) {
      return res.status(400).json({ error: 'This password reset link is invalid or expired. Request a new one.' });
    }
    return res.json({ message: 'Password updated. You can now sign in.' });
  });

  router.get('/session', async (req, res) => {
    if (!requireUser(req, res)) return;
    const user = await store.getUserProfile(req.authUser.id);
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    return res.json({
      user: {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      }
    });
  });

  router.get('/sessions', async (req, res) => {
    if (!requireUser(req, res)) return;
    const sessions = await store.getUserSessions(req.authUser.id);
    return res.json(sessions.map((session) => ({
      ...session,
      id: Number(session.id),
      current: Number(session.id) === req.authSessionId
    })));
  });

  router.delete('/sessions/:id', async (req, res) => {
    if (!requireUser(req, res)) return;
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Session id must be a positive integer' });
    if (!await store.revokeUserSession(req.authUser.id, id)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    return res.sendStatus(204);
  });

  router.get('/profile', async (req, res) => {
    if (!requireUser(req, res)) return;
    const user = await store.getUserProfile(req.authUser.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    return res.json({
      user: {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      }
    });
  });

  router.patch('/profile', async (req, res) => {
    if (!requireUser(req, res)) return;
    const firstName = normalizeProfileName(req.body?.first_name);
    const lastName = normalizeProfileName(req.body?.last_name);
    const user = await store.updateUserProfile(req.authUser.id, {
      first_name: firstName,
      last_name: lastName
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    return res.json({
      user: {
        id: user.id,
        email: user.email,
        first_name: user.first_name || '',
        last_name: user.last_name || ''
      },
      message: 'Profile updated.'
    });
  });

  router.post('/password', async (req, res) => {
    if (!requireUser(req, res)) return;
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
    if (newPassword.length < 8 || newPassword.length > 1024) {
      return res.status(400).json({ error: 'New password must be between 8 and 1024 characters.' });
    }

    const user = await store.getUserPassword(req.authUser.id);
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    if (!currentPassword || !(await bcrypt.compare(currentPassword, user.encrypted_password))) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ error: 'Choose a new password different from the current password.' });
    }

    const encryptedPassword = await bcrypt.hash(newPassword, 10);
    await store.updateUserPassword(req.authUser.id, encryptedPassword, req.authSessionId);
    return res.json({ message: 'Password updated.' });
  });

  router.get('/security', async (req, res) => {
    if (!requireUser(req, res)) return;
    const settings = await securitySettings(req.authUser.id);
    if (!settings) return res.status(404).json({ error: 'User not found' });
    return res.json(settings);
  });

  router.get('/api-keys', async (req, res) => {
    if (!requireUser(req, res)) return;
    return res.json(await store.getApiKeysByUser(req.authUser.id));
  });

  router.post('/api-keys', async (req, res) => {
    if (!requireUser(req, res)) return;
    const label = normalizeApiKeyLabel(req.body?.label);
    const key = normalizeApiKeyValue(req.body?.key);
    if (!hasText(label)) return res.status(400).json({ error: 'API key label is required' });
    if (!hasText(key)) return res.status(400).json({ error: 'API key value is required' });
    // Without a scope a key gets full access, which is what the pm CLI and the Mac app rely on.
    const scope = req.body?.scope === undefined ? 'read write' : normalizeScope(req.body.scope);
    if (!scope) return res.status(400).json({ error: 'API key scope must be "read" or "read write"' });
    try {
      const created = await store.createApiKey(req.authUser.id, { label, key, scope });
      return res.status(201).json(created);
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'That API key already exists' });
      }
      throw error;
    }
  });

  router.patch('/api-keys/:id', async (req, res) => {
    if (!requireUser(req, res)) return;
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'API key id must be a positive integer' });
    const updates = {};
    if (Object.hasOwn(req.body || {}, 'label')) {
      updates.label = normalizeApiKeyLabel(req.body.label);
      if (!hasText(updates.label)) return res.status(400).json({ error: 'API key label cannot be empty' });
    }
    if (Object.hasOwn(req.body || {}, 'key')) {
      updates.key = normalizeApiKeyValue(req.body.key);
      if (!hasText(updates.key)) return res.status(400).json({ error: 'API key value cannot be empty' });
    }
    if (Object.hasOwn(req.body || {}, 'scope')) {
      updates.scope = normalizeScope(req.body.scope);
      if (!updates.scope) return res.status(400).json({ error: 'API key scope must be "read" or "read write"' });
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'At least one API key field is required' });
    try {
      const updated = await store.updateApiKey(req.authUser.id, id, updates);
      if (!updated) return res.status(404).json({ error: 'API key not found' });
      return res.json(updated);
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'That API key already exists' });
      }
      throw error;
    }
  });

  router.delete('/api-keys/:id', async (req, res) => {
    if (!requireUser(req, res)) return;
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'API key id must be a positive integer' });
    if (!await store.deleteApiKey(req.authUser.id, id)) return res.status(404).json({ error: 'API key not found' });
    return res.sendStatus(204);
  });

  router.post('/otp/setup', async (req, res) => {
    if (!requireUser(req, res)) return;
    if (!otpSecretEncryptionKey) return res.status(503).json({ error: 'OTP secret encryption is not configured' });

    const user = await store.getUserOtpSettings(req.authUser.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (isOtpEnabled(user)) return res.status(409).json({ error: 'Disable two-factor authentication before replacing its secret' });

    const secret = generateOtpSecret();
    const encryptedSecret = encryptOtpSecretForStorage(secret, otpSecretEncryptionKey);
    if (!await store.saveUserOtpSecret(req.authUser.id, encryptedSecret)) {
      return res.status(409).json({ error: 'Two-factor settings changed; reload and try again' });
    }
    const label = encodeURIComponent(`pm:${req.authUser.email}`);
    const issuer = encodeURIComponent('pm');
    return res.json({
      secret,
      otpauth_uri: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`
    });
  });

  router.post('/otp/enable', async (req, res) => {
    if (!requireUser(req, res)) return;
    const user = await store.getUserOtpSettings(req.authUser.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (isOtpEnabled(user)) return res.json(await securitySettings(req.authUser.id));
    if (!user.encrypted_otp_secret) return res.status(409).json({ error: 'Set up an authenticator before enabling two-factor authentication' });

    const timestep = validOtpTimestep(user, req.body?.otp_attempt, otpSecretEncryptionKey);
    if (timestep === null || !await store.consumeUserOtp(req.authUser.id, timestep)) {
      return res.status(401).json({ error: 'Invalid two-factor code' });
    }
    if (!await store.enableUserOtp(req.authUser.id)) {
      return res.status(409).json({ error: 'Two-factor settings changed; reload and try again' });
    }
    return res.json(await securitySettings(req.authUser.id));
  });

  router.post('/otp/disable', async (req, res) => {
    if (!requireUser(req, res)) return;
    const user = await store.getUserOtpSettings(req.authUser.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!isOtpEnabled(user)) return res.json(await securitySettings(req.authUser.id));
    if (!(await verifyAndConsumeOtp(user, req.body?.otp_attempt, store, otpSecretEncryptionKey))) {
      return res.status(401).json({ error: 'Invalid two-factor code' });
    }
    await store.disableUserOtp(req.authUser.id);
    return res.json(await securitySettings(req.authUser.id));
  });

  return router;
}

export default { createAuthRouter };
