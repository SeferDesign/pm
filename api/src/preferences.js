// How each person has pm set up, saved with them (one setting per person, `preferences_user_<id>`): which sidebar sections
// are folded away, which terminal and editor open on their Mac, where their Mac serves iPhone builds, what a task's row shows, and the Tasks page views they saved.
// A shared token with no person behind it uses one shared set.
import { defaultEmailClient, emailClients } from './email-links.js';
import { defaultEmailQuery } from './gmail.js';

/** The sidebar's sections, as the web app and the Apple apps name them. */
export const sidebarSections = ['work', 'routine', 'library', 'system'];
/** The terminals "Open in terminal" can use, and where agents that run in a terminal (Claude Code, Codex) go. Rex is the default. */
export const terminalApps = ['rex', 'ghostty', 'iterm', 'terminal'];
export const defaultTerminalApp = 'rex';
/** The editors "Open in editor" can use. Zed is the default. */
export const editorApps = ['zed', 'vscode'];
export const defaultEditorApp = 'zed';
/** What a task's row can show (Settings → Appearance → Tasks → Preview), in the order the settings list them. All are on until turned off. */
export const taskPreviewItems = ['agent', 'pull_request', 'client', 'project', 'source', 'source_logo', 'assigned', 'dates'];

/** Every item with its choice: on unless the person turned it off. */
const taskPreviewOff = ['client', 'source'];
export const taskPreviewOf = (saved) => Object.fromEntries(taskPreviewItems.map((item) => [item, saved?.[item] ?? !taskPreviewOff.includes(item)]));

/** The saved views as kept: only well-formed ones (a stored list can be from an older build, or damaged). */
const savedViewsOf = (saved) => (Array.isArray(saved) ? saved.filter((view) => view && typeof view.id === 'string' && typeof view.name === 'string' && view.filters && typeof view.filters === 'object').map(({ id, name, filters, hide_when_empty: hide }) => ({ id, name, filters, ...(hide === true && { hide_when_empty: true }) })) : []);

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

const preferencesName = (userId) => (userId ? `preferences_user_${Number(userId)}` : 'preferences');

/** What is saved for a person, as it is. */
export const rawPreferences = (store, userId) => readSaved(store, userId);

async function readSaved(store, userId) {
  try {
    return JSON.parse((await store.getSetting(preferencesName(userId))) || '{}') || {};
  } catch {
    return {}; // unreadable: start again from nothing
  }
}

/**
 * What each Google account is used for, by this person: `{ "<account id>": { calendar, email } }` as saved, only well-formed entries. Calendar is on
 * unless switched off (it always was); email is on only where it was turned on (the old single "include email" choice counts for every account until
 * an account has its own).
 */
export function googleUseOf(saved) {
  const own = saved?.google_accounts && typeof saved.google_accounts === 'object' && !Array.isArray(saved.google_accounts) ? saved.google_accounts : {};
  return Object.fromEntries(Object.entries(own).filter(([id, use]) => /^\d+$/.test(id) && use && typeof use === 'object')
    .map(([id, use]) => [id, {
      ...(typeof use.calendar === 'boolean' && { calendar: use.calendar }), ...(typeof use.email === 'boolean' && { email: use.email }),
      ...(emailClients.includes(use.email_client) && { email_client: use.email_client })
    }]));
}

/** `(accountId) => { calendar, email, email_client }` for a person, with the defaults applied. */
export async function googleUse(store, userId) {
  const saved = await readSaved(store, userId);
  const own = googleUseOf(saved);
  return (accountId) => ({ calendar: own[accountId]?.calendar ?? true, email: own[accountId]?.email ?? saved.include_email === true, email_client: own[accountId]?.email_client ?? defaultEmailClient });
}

/** A person's preferences, with a default for each that was never chosen (or whose app is no longer offered). */
export async function readPreferences(store, userId) {
  const saved = await readSaved(store, userId);
  const own = googleUseOf(saved);
  const accounts = (await store.listAccounts({ provider: 'google' })).map((account) => ({
    account_id: account.id, login: account.login, name: account.name || null, avatar_url: account.avatar_url || null, status: account.status || 'ok', disabled: Boolean(account.disabled),
    calendar: own[account.id]?.calendar ?? true, email: own[account.id]?.email ?? saved.include_email === true, email_client: own[account.id]?.email_client ?? defaultEmailClient
  }));
  return {
    collapsed_sections: sidebarSections.filter((name) => (saved.collapsed_sections || []).includes(name)),
    sidebar_sections: sidebarSections,
    terminal_app: terminalApps.includes(saved.terminal_app) ? saved.terminal_app : defaultTerminalApp,
    terminal_apps: terminalApps,
    editor_app: editorApps.includes(saved.editor_app) ? saved.editor_app : defaultEditorApp,
    editor_apps: editorApps,
    // Where this person's Mac serves iPhone builds on the tailnet (`make send-iphone` tells pm), or null.
    build_url: tailnetOrigin(saved.build_url),
    task_preview: taskPreviewOf(saved.task_preview),
    // The Tasks page's filters and sort, kept under a name: [{ id, name, filters, hide_when_empty? }] (task-filters.js).
    saved_views: savedViewsOf(saved.saved_views),
    // Projects pinned in the sidebar, by id, in the order they were pinned.
    pinned_projects: (Array.isArray(saved.pinned_projects) ? saved.pinned_projects : []).filter((id) => Number.isInteger(id) && id > 0),
    task_preview_items: taskPreviewItems,
    // Email in Needs Me (Gmail, read when the page loads and never saved): off until chosen, and the search that says which mail counts.
    // Which Google accounts this person uses for their calendar and for email on Needs Me (each on its own), and whether any email is on.
    google_accounts: accounts,
    email_clients: emailClients,
    include_email: accounts.some((account) => account.email),
    email_query: typeof saved.email_query === 'string' && saved.email_query.trim() ? saved.email_query.trim().slice(0, 200) : defaultEmailQuery
  };
}

/** Saves what was changed, keeping the rest. The caller has checked the values. */
export async function savePreferences(store, userId, changes) {
  const saved = await readSaved(store, userId);
  const next = {
    collapsed_sections: saved.collapsed_sections,
    terminal_app: saved.terminal_app,
    editor_app: saved.editor_app,
    build_url: saved.build_url,
    task_preview: saved.task_preview,
    saved_views: saved.saved_views,
    pinned_projects: saved.pinned_projects,
    include_email: saved.include_email,
    google_accounts: saved.google_accounts,
    email_query: saved.email_query,
    ...changes
  };
  await store.setSetting(preferencesName(userId), JSON.stringify(Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined))));
}
