// Getting notifications to people: an email through the SMTP setup the password reset already uses, a push to each iPhone or iPad,
// and (for the Mac) the notifications `pm agent` collects and shows. Each channel keeps a cursor per person, so a notification
// goes out once, in order, and not at all while it is quiet hours (it waits for them to end, unless it has got stale).
import { getTransporter } from '../email/password-reset-mailer.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { inQuietHours, wantsEmail, wantsPush } from './settings.js';

// A notification this old when its channel gets to it (quiet hours, or the server was down) is no longer news.
export const staleAfterMs = 24 * 3_600_000;

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

/** A pm path ("/tasks/12") as an address people can open from outside pm; an address already complete is left alone. */
export function absoluteUrl(url, appUrl) {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return appUrl ? `${String(appUrl).replace(/\/+$/, '')}${url}` : null;
}

/** What a person has asked to hear: the event types they switched on (and the digest if it is on), still fresh at `now`. */
export function wanted(items, settings, now) {
  return items.filter((item) => (item.kind === 'digest' ? settings.digest : item.kind === 'test' || settings.events[item.kind]) && now - Date.parse(item.created_at) < staleAfterMs);
}

/** Notifications as the messages to send: the digest and anything else on its own, and several ordinary ones as one. */
export function messagesFor(items) {
  const separate = items.filter((item) => item.kind === 'digest' || item.kind === 'test');
  const rest = items.filter((item) => !separate.includes(item));
  const messages = separate.map((item) => ({ id: item.id, kind: item.kind, title: item.title, body: item.body, url: item.url, items: [item] }));
  if (rest.length === 1) messages.push({ id: rest[0].id, kind: rest[0].kind, title: rest[0].title, body: rest[0].body, url: rest[0].url, items: rest });
  else if (rest.length) {
    const titles = rest.map((item) => item.title);
    messages.push({ id: rest.at(-1).id, kind: 'group', title: `pm: ${rest.length} updates`, body: `${titles.slice(0, 3).join(' · ')}${titles.length > 3 ? ` · and ${titles.length - 3} more` : ''}`, url: '/', items: rest });
  }
  return messages;
}

/** A push's body: what a digest holds is long, so it shows its first few lines. */
export function pushBody(message) {
  if (message.kind !== 'digest') return message.body ? String(message.body).slice(0, 200) : null;
  const lines = String(message.body || '').split('\n').filter((line) => line.startsWith('- ')).slice(0, 3).map((line) => line.slice(2));
  return lines.join(' · ').slice(0, 200) || null;
}

/** The email for a message: plain text and a light HTML version, each with a link back into pm. */
export function renderEmail(message, appUrl) {
  const link = (url) => absoluteUrl(url, appUrl);
  const entries = message.kind === 'group' ? message.items : [message];
  const text = entries.map((item) => [item.title, item.body, link(item.url)].filter(Boolean).join('\n')).join('\n\n');
  const html = entries.map((item) => {
    const lines = String(item.body || '').split('\n');
    const body = lines.map((line) => (line.startsWith('- ') ? `<li>${escapeHtml(line.slice(2))}</li>` : line ? `<p style="margin:0 0 8px">${escapeHtml(line)}</p>` : '')).join('')
      .replace(/(<li>.*?<\/li>)+/g, (list) => `<ul style="margin:0 0 12px;padding-left:20px">${list}</ul>`);
    const href = link(item.url);
    return `<h3 style="margin:0 0 6px;font-size:15px">${escapeHtml(item.title)}</h3>${body}${href ? `<p style="margin:0 0 16px"><a href="${escapeHtml(href)}">Open in pm</a></p>` : ''}`;
  }).join('<hr style="border:0;border-top:1px solid #ddd;margin:16px 0">');
  return {
    subject: `${process.env.NODE_ENV === 'development' ? 'DEV - ' : ''}${message.title}`,
    text: `${text}\n\n-- \nYou get this from pm. Change what it tells you in Settings > Notifications.`,
    html: `<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#222">${html}<p style="color:#888;font-size:12px">You get this from pm. Change what it tells you in Settings &gt; Notifications.</p></div>`
  };
}

/** Sends one message by email with the shared transporter. */
export async function sendEmail({ to, message, appUrl }, transport = getTransporter()) {
  await transport.sendMail({ from: process.env.SMTP_FROM || 'pm <noreply@localhost>', to, ...renderEmail(message, appUrl) });
}

export function createDelivery({ store, sender, mailer = sendEmail, appUrl = process.env.PUBLIC_APP_URL, now = () => new Date(), log = console } = {}) {
  const zoneOf = async (userId) => planningZone(await loadPlanning(store, userId).catch(() => ({})));

  async function pushTo(userId, messages) {
    const devices = (await store.listPushDevices(userId)).filter((device) => device.platform === 'ios');
    if (!devices.length || !messages.length) return;
    if (!sender.configured) throw new Error('Push is not set up on the server (APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID and APNS_TOPIC)');
    const failures = [];
    for (const message of messages) {
      const results = await sender.deliver(devices, { title: message.title, body: pushBody(message), url: absoluteUrl(message.url, appUrl) || message.url, id: message.id, thread: message.kind });
      for (const result of results) {
        if (result.gone) await store.deletePushDevice(result.device.token);
        else if (!result.ok) failures.push(result.reason || `status ${result.status}`);
      }
    }
    if (failures.length) throw new Error(`Push failed: ${[...new Set(failures)].join(', ')}`);
  }

  async function emailTo(userId, messages) {
    if (!messages.length) return;
    const profile = await store.getUserProfile(userId);
    if (!profile?.email) throw new Error('There is no email address on this account');
    for (const message of messages) await mailer({ to: profile.email, message, appUrl });
  }

  /** One channel's pass for one person. `send(items)` gets what is due. Returns how many were sent. */
  async function pass(row, field, send) {
    const at = now();
    if (inQuietHours(row.settings, at, await zoneOf(row.user_id))) return 0;
    const pending = await store.pendingNotifications(row.user_id, row[field]);
    if (!pending.length) return 0;
    // Take them first, so a second server at the same moment (a deploy) does not send the same ones again.
    if (!await store.advanceNotificationCursor(row.user_id, field, row[field], pending.at(-1).id)) return 0;
    row[field] = pending.at(-1).id;
    const items = wanted(pending, row.settings, at.getTime()).filter((item) => item.kind !== 'test' || field === 'local_cursor');
    if (items.length) await send(items);
    return items.length;
  }

  return {
    sender,
    /** Email and push for everyone who asked for them. A channel that fails is noted on the person, and the others go on. */
    async deliverAll() {
      let sent = 0;
      for (const row of await store.listNotificationSettings()) {
        const errors = [];
        for (const [field, wants, send] of [
          ['email_cursor', wantsEmail, (items) => emailTo(row.user_id, messagesFor(items.filter((item) => item.kind !== 'test')))],
          ['push_cursor', wantsPush, (items) => pushTo(row.user_id, messagesFor(items.filter((item) => item.kind !== 'test')))]
        ]) {
          if (!wants(row.settings)) continue;
          try {
            sent += await pass(row, field, send);
          } catch (error) {
            log.error(`notifications: ${field.replace('_cursor', '')} for user ${row.user_id}:`, error.message);
            errors.push(error.message);
          }
        }
        if (errors.length || row.delivery_error) await store.setNotificationState(row.user_id, { delivery_error: errors.length ? errors.join('; ').slice(0, 500) : null });
      }
      return sent;
    },

    /** What `pm agent` should show on the Mac for this person: due push notifications it has not collected yet. */
    async claimLocal(userId) {
      const row = await store.getNotificationSettings(userId);
      if (!row || !wantsPush(row.settings)) return [];
      let items = [];
      await pass(row, 'local_cursor', async (due) => { items = due; });
      return messagesFor(items).map((message) => ({ id: message.id, kind: message.kind, title: message.title, body: pushBody(message), url: message.url, absolute_url: absoluteUrl(message.url, appUrl) }));
    },

    /** Sends a test straight away to the channels a person chose: `{ email, push }`, each saying what happened. */
    async sendTest(userId) {
      const row = await store.getNotificationSettings(userId);
      const settings = row?.settings;
      const result = { email: 'off', push: 'off' };
      if (!settings || settings.channel === 'neither') return result;
      const message = { id: null, kind: 'test', title: 'pm test notification', body: 'If you can read this, pm can reach you here.', url: '/settings/notifications', items: [] };
      // Kept too, so the Mac (which collects its notifications) and the inbox show it.
      await store.recordNotification({ kind: 'test', user_id: userId, title: message.title, body: message.body, url: message.url });
      if (wantsEmail(settings)) {
        try { await emailTo(userId, [message]); result.email = 'sent'; } catch (error) { result.email = error.message; }
      }
      if (wantsPush(settings)) {
        const devices = (await store.listPushDevices(userId)).filter((device) => device.platform === 'ios');
        if (!devices.length) result.push = 'No iPhone or iPad is registered; the Mac shows it through pm agent';
        else {
          try { await pushTo(userId, [message]); result.push = `sent to ${devices.length} ${devices.length === 1 ? 'device' : 'devices'}`; } catch (error) { result.push = error.message; }
        }
      }
      return result;
    }
  };
}
