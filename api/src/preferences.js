// How each person has pm set up, saved with them (one setting per person, `preferences_user_<id>`): which sidebar sections
// are folded away, and which terminal and editor open on their Mac. A shared token with no person behind it uses one shared set.

/** The sidebar's sections, as the web app and the Apple apps name them. */
export const sidebarSections = ['work', 'routine', 'library', 'system'];
/** The terminals "Open in Terminal" can use, and where agents that run in a terminal (Claude Code, Codex) go. Rex is the default. */
export const terminalApps = ['rex', 'ghostty', 'iterm', 'terminal'];
export const defaultTerminalApp = 'rex';
/** The editors "Open in editor" can use. Zed is the default. */
export const editorApps = ['zed', 'vscode'];
export const defaultEditorApp = 'zed';

const preferencesName = (userId) => (userId ? `preferences_user_${Number(userId)}` : 'preferences');

async function readSaved(store, userId) {
  try {
    return JSON.parse((await store.getSetting(preferencesName(userId))) || '{}') || {};
  } catch {
    return {}; // unreadable: start again from nothing
  }
}

/** A person's preferences, with a default for each that was never chosen (or whose app is no longer offered). */
export async function readPreferences(store, userId) {
  const saved = await readSaved(store, userId);
  return {
    collapsed_sections: sidebarSections.filter((name) => (saved.collapsed_sections || []).includes(name)),
    sidebar_sections: sidebarSections,
    terminal_app: terminalApps.includes(saved.terminal_app) ? saved.terminal_app : defaultTerminalApp,
    terminal_apps: terminalApps,
    editor_app: editorApps.includes(saved.editor_app) ? saved.editor_app : defaultEditorApp,
    editor_apps: editorApps
  };
}

/** Saves what was changed, keeping the rest. The caller has checked the values. */
export async function savePreferences(store, userId, changes) {
  const saved = await readSaved(store, userId);
  const next = {
    collapsed_sections: saved.collapsed_sections,
    terminal_app: saved.terminal_app,
    editor_app: saved.editor_app,
    ...changes
  };
  await store.setSetting(preferencesName(userId), JSON.stringify(Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined))));
}
