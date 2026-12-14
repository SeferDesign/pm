// Getting notifications to people: an email through the SMTP setup the password reset already uses, a push to each iPhone or iPad,
// and (for the Mac) the notifications the Mac app collects and shows. Each channel keeps a cursor per person, so a notification
// goes out once, in order, and not at all while it is quiet hours (it waits for them to end, unless it has got stale).
import { getTransporter } from '../email/password-reset-mailer.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { defaultNotificationSettings, inQuietHours, wantsEmail, wantsPush } from './settings.js';

// A notification this old when its channel gets to it (quiet hours, or the server was down) is no longer news.
export const staleAfterMs = 24 * 3_600_000;

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

/** A pm path ("/tasks/12") as the web address people can open from outside pm; an address already complete is left alone. */
export function absoluteUrl(url, appUrl) {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return appUrl ? `${String(appUrl).replace(/\/+$/, '')}${url}` : null;
}

/** What a person has asked to hear: the event types they switched on (and the digest if it is on), still fresh at `now`. */
export function wanted(items, settings, now) {
  return items.filter((item) => (item.kind === 'digest' ? settings.digest : item.kind === 'test' || ({ ...defaultNotificationSettings.events, ...settings.events })[item.kind]) && now - Date.parse(item.created_at) < staleAfterMs);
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

/** The address that makes iOS offer to install the app whose manifest is served at `origin` (an https address, which the caller has checked). */
export const installLink = (origin) => `itms-services://?action=download-manifest&url=${origin}/manifest.plist`;

/**
 * The origin of a build served on a tailnet (`https://my-mac.my-tailnet.ts.net:38443`) from what a client sent, or null for anything
 * else: only https on a Tailscale name, so this cannot be used to send someone to another site.
 */
export function tailnetOrigin(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(url.hostname) && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

// The pm pages the app opens itself (seferpm://). A page the app has no screen for is left to the web link.
const appPages = ['plan', 'upcoming', 'tasks', 'notes', 'projects', 'clients', 'changes', 'sources', 'linear', 'accounts', 'agents', 'meeting', 'onboarding'];

/** A pm web path (`/tasks/12`) as the link that opens it in the app (`seferpm://task/12`), or null for anything else (another address, a page the app lacks). */
export function appLink(url) {
  if (!url || /^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  const parts = String(url).split('?')[0].split('/').filter(Boolean);
  if (!parts.length) return 'seferpm://today';
  if (parts[0] === 'tasks') return /^\d+$/.test(parts[1] || '') ? `seferpm://task/${parts[1]}` : 'seferpm://tasks';
  return appPages.includes(parts[0]) ? `seferpm://${parts[0] === 'agents' ? 'agentRuns' : parts[0]}` : null;
}

/** A link in an email: opens the app where there is a page for it, with the same page on the web beside it for a browser or a computer without the app. */
function linksFor(url, appUrl) {
  const web = absoluteUrl(url, appUrl);
  const app = appLink(url);
  return { app, web: web && web !== app ? web : null };
}

/** The email for a message: plain text and a light HTML version. Every item links into the app (and to the web), the digest's each task. */
export function renderEmail(message, appUrl) {
  const digest = message.kind === 'digest' ? message.items?.[0]?.data?.sections : null;
  const entries = message.kind === 'group' ? message.items : [message];
  const text = [];
  const html = [];
  const anchor = (href, label) => `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
  if (digest?.length) {
    text.push(message.title, '');
    html.push(`<h3 style="margin:0 0 10px;font-size:15px">${escapeHtml(message.title)}</h3>`);
    for (const section of digest) {
      text.push(section.title);
      html.push(`<p style="margin:12px 0 4px;font-weight:600">${escapeHtml(section.title)}</p><ul style="margin:0 0 8px;padding-left:20px">`);
      for (const item of section.items) {
        const { app, web } = linksFor(item.url, appUrl);
        text.push(`- ${item.title}${item.detail ? ` (${item.detail})` : ''}${app || web ? ` ${app || web}` : ''}`);
        const title = app || web ? anchor(app || web, item.title) : escapeHtml(item.title);
        html.push(`<li>${title}${item.detail ? ` <span style="color:#666">${escapeHtml(item.detail)}</span>` : ''}${app && web ? ` <a style="color:#888;font-size:12px" href="${escapeHtml(web)}">web</a>` : ''}</li>`);
      }
      if (section.more) { text.push(`- and ${section.more} more`); html.push(`<li style="color:#666">and ${section.more} more</li>`); }
      text.push('');
      html.push('</ul>');
    }
    const { app, web } = linksFor(message.url, appUrl);
    if (app || web) html.push(`<p style="margin:12px 0 16px">${app ? anchor(app, 'Open pm') : ''}${app && web ? ' · ' : ''}${web ? anchor(web, app ? 'on the web' : 'Open pm') : ''}</p>`);
    if (app) text.push(`Open pm: ${app}`);
  } else {
    for (const item of entries) {
      const { app, web } = linksFor(item.url, appUrl);
      text.push([item.title, item.body, app, web].filter(Boolean).join('\n'), '');
      const lines = String(item.body || '').split('\n');
      const body = lines.map((line) => (line.startsWith('- ') ? `<li>${escapeHtml(line.slice(2))}</li>` : line ? `<p style="margin:0 0 8px">${escapeHtml(line)}</p>` : '')).join('')
        .replace(/(<li>.*?<\/li>)+/g, (list) => `<ul style="margin:0 0 12px;padding-left:20px">${list}</ul>`);
      const links = [app && anchor(app, 'Open in pm'), web && anchor(web, app ? 'on the web' : 'Open in pm')].filter(Boolean).join(' · ');
      html.push(`<h3 style="margin:0 0 6px;font-size:15px">${escapeHtml(item.title)}</h3>${body}${links ? `<p style="margin:0 0 16px">${links}</p>` : ''}`);
    }
  }
  return {
    subject: `${process.env.NODE_ENV === 'development' ? 'DEV - ' : ''}${message.title}`,
    text: `${text.join('\n').trimEnd()}\n\n-- \nYou get this from pm. Change what it tells you in Settings > Notifications.`,
    html: `<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#222">${html.join(digest?.length ? '' : '<hr style="border:0;border-top:1px solid #ddd;margin:16px 0">')}<p style="color:#888;font-size:12px">You get this from pm. Change what it tells you in Settings &gt; Notifications.</p></div>`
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
      const results = await sender.deliver(devices, { title: message.title, body: pushBody(message), url: message.url, id: message.id, thread: message.kind });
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

    /** What the Mac app should show for this person: due push notifications it has not collected yet. */
    async claimLocal(userId) {
      const row = await store.getNotificationSettings(userId);
      if (!row || !wantsPush(row.settings)) return [];
      let items = [];
      await pass(row, 'local_cursor', async (due) => { items = due; });
      return messagesFor(items).map((message) => ({ id: message.id, kind: message.kind, title: message.title, body: pushBody(message), url: message.url }));
    },

    /**
     * Tells this person's iPhones and iPads a build is ready to install: a push, straight away (quiet hours do not hold it, and it
     * is not kept in the inbox or handed to the Mac), whose tap opens iOS's install prompt for the manifest at `origin`.
     * Returns what happened, as `sendTest` does for push.
     */
    async sendBuild(userId, { origin, version, build }) {
      const row = await store.getNotificationSettings(userId);
      if (!row || !wantsPush(row.settings)) return { push: 'off' };
      const devices = (await store.listPushDevices(userId)).filter((device) => device.platform === 'ios');
      if (!devices.length) return { push: 'No iPhone or iPad is registered' };
      const label = [version, build && `build ${build}`].filter(Boolean).join(' · ');
      const message = { id: null, kind: 'build', title: 'A new pm build is ready', body: `${label ? `${label}. ` : ''}Tap to install.`, url: installLink(origin), items: [] };
      try { await pushTo(userId, [message]); return { push: `sent to ${devices.length} ${devices.length === 1 ? 'device' : 'devices'}` }; } catch (error) { return { push: error.message }; }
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
        if (!devices.length) result.push = 'No iPhone or iPad is registered; the Mac app shows it while it is running';
        else {
          try { await pushTo(userId, [message]); result.push = `sent to ${devices.length} ${devices.length === 1 ? 'device' : 'devices'}`; } catch (error) { result.push = error.message; }
        }
      }
      return result;
    }
  };
}
