// Helpers shared by the account tests: an app wired to the in-memory store, and an in-process client (test-support/http.js).
import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createApp } from '../src/app.js';
import { client } from './http.js';
import { MemoryStore } from './memory-store.js';

export const TEST_API_ACCESS_TOKEN = 'test-api-token';

export function encryptOtpSecret(secret, encryptionKey) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(encryptionKey, salt, 2000, 32, 'sha1');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return {
    encrypted_otp_secret: encrypted.toString('base64'),
    encrypted_otp_secret_iv: iv.toString('base64'),
    encrypted_otp_secret_salt: salt.toString('base64')
  };
}

// A client for the app with no credentials, for tests of what an unauthenticated caller gets.
export function anonymous(app) {
  return client(app);
}

// A client that is already authenticated with the static API access token.
export function request(app) {
  const agent = client(app);
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const original = agent[method];
    agent[method] = (...args) => original(...args).set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`);
  }
  return agent;
}

export function createTestApp(options = {}) {
  return createApp({ store: new MemoryStore(), apiAccessToken: TEST_API_ACCESS_TOKEN, buildEnv: 'local', sync: async () => ({}), ...options });
}
