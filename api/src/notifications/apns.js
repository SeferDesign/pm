// Apple's push service (APNs), for iPhones and iPads. A provider token (a JWT signed with the .p8 key from the developer account)
// authorizes each request; nothing here is specific to anyone: the key, its id, the team and the app's bundle id come from the
// environment (APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_TOPIC).
import { createPrivateKey, sign } from 'node:crypto';
import http2 from 'node:http2';

const hosts = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };
const b64url = (value) => Buffer.from(value).toString('base64url');
// A provider token is good for an hour; Apple wants a new one no more than once every 20 minutes and no less than hourly.
const tokenLifetimeMs = 40 * 60_000;

/** The APNs settings from the environment, or null when push is not set up. The key may be given with `\n` for its line breaks. */
export function apnsConfig(env = process.env) {
  const key = String(env.APNS_KEY || '').replace(/\\n/g, '\n').trim();
  if (!key || !env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_TOPIC) return null;
  return { key, keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID, topic: env.APNS_TOPIC };
}

/** `Authorization` bearer for APNs: ES256 over `{ iss: team, iat }`. */
export function providerToken(config, now = Date.now()) {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const claims = b64url(JSON.stringify({ iss: config.teamId, iat: Math.floor(now / 1000) }));
  const signature = sign('sha256', Buffer.from(`${head}.${claims}`), { key: createPrivateKey(config.key), dsaEncoding: 'ieee-p1363' });
  return `${head}.${claims}.${b64url(signature)}`;
}

function send(session, { config, token, device, payload, headers }) {
  return new Promise((resolve) => {
    let status = 0;
    let text = '';
    let settled = false;
    const finish = (result) => { if (!settled) { settled = true; resolve(result); } };
    const request = session.request({
      ':method': 'POST', ':path': `/3/device/${device.token}`, authorization: `bearer ${token}`, 'apns-topic': config.topic,
      'apns-push-type': 'alert', 'apns-priority': '10', ...headers
    });
    request.setTimeout?.(15_000, () => { request.close?.(); finish({ ok: false, status: 0, reason: 'timed out' }); });
    request.on('response', (head) => { status = Number(head[':status']); });
    request.on('data', (chunk) => { text += chunk; });
    request.on('end', () => {
      let reason = null;
      try { reason = JSON.parse(text || '{}').reason ?? null; } catch { reason = null; }
      finish({ ok: status === 200, status, reason });
    });
    request.on('error', (error) => finish({ ok: false, status: 0, reason: error.message }));
    request.end(JSON.stringify(payload));
  });
}

/**
 * Sends to devices: `deliver(devices, { title, body, url, id })` (an alert) and `badge(devices, count)` (the icon's number) each
 * resolve to one result per device ({ device, ok, gone, reason }).
 * `gone` means APNs says the token is no longer any good (the app was removed), so it should be forgotten. `connect` is
 * http2.connect, replaceable in tests.
 */
export function createApnsSender({ config = apnsConfig(), connect = http2.connect, now = Date.now } = {}) {
  let cached = null;
  const authorization = () => {
    if (!cached || now() - cached.at > tokenLifetimeMs) cached = { at: now(), token: providerToken(config, now()) };
    return cached.token;
  };
  const post = async (devices, payload) => {
    if (!config) return devices.map((device) => ({ device, ok: false, gone: false, reason: 'Push is not set up on the server (APNS_KEY)' }));
    const sessions = new Map();
    const sessionFor = (environment) => {
      const name = environment === 'sandbox' ? 'sandbox' : 'production';
      if (!sessions.has(name)) {
        const session = connect(hosts[name]);
        session.on('error', () => {});
        sessions.set(name, session);
      }
      return sessions.get(name);
    };
    try {
      return await Promise.all(devices.map(async (device) => {
        const result = await send(sessionFor(device.environment), { config, token: authorization(), device, payload, headers: {} });
        return { device, ...result, gone: result.status === 410 || ['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic'].includes(result.reason) };
      }));
    } finally {
      for (const session of sessions.values()) session.close?.();
    }
  };
  return {
    configured: Boolean(config),
    deliver(devices, { title, body, url = null, id = null, thread = null }) {
      return post(devices, { aps: { alert: { title, ...(body && { body }) }, sound: 'default', ...(thread && { 'thread-id': thread }) }, ...(url && { url }), ...(id && { notification_id: id }) });
    },
    /** Sets the number on the app's icon (0 takes it off): no alert and no sound. */
    badge(devices, count) {
      return post(devices, { aps: { badge: count } });
    }
  };
}
