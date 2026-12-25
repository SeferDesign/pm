import { emailClients } from '../email-links.js';
import { agentApps, defaultAgentApp, defaultResearchApp, researchApps } from '../db/store.js';
import { bizEnvironments } from '../biz.js';
import { clickupLinkTargets, defaultClickupLinks, defaultLinearLinks, fail } from './inputs.js';
import { randomUUID } from 'node:crypto';
import { cleanSavedViews } from '../task-filters.js';
import { cleanDesignTools, defaultDesignServers, designToolKinds, readDesignTools } from '../design.js';
import { editorApps, googleUseOf, rawPreferences, readPreferences, savePreferences, sidebarSections, taskPreviewItems, taskPreviewOf, terminalApps } from '../preferences.js';

/** How many days without activity make an open task stale (30 until it is changed). */
export const defaultStaleDays = 30;
export async function staleDaysSetting(store) {
  const days = Number(await store.getSetting('stale_days'));
  return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : defaultStaleDays;
}

/** Where pm's own repository is on the Mac (the setting `pm_repo`): an absolute path, or one under `~`. Empty clears it. */
export function repoPathInput(value) {
  if (value === null || value === '') return '';
  const path = typeof value === 'string' ? value.trim() : '';
  if (!path || path.length > 1024 || /[\0\r\n]/.test(path) || !(path.startsWith('/') || path.startsWith('~/'))) fail(400, 'pm_repo must be the full path of the folder on your Mac, such as /Users/you/sites/pm (empty for none)');
  return path.replace(/\/+$/, '') || '/';
}

export function settingsRoutes({ oauth, store, useBiz, v1 }) {
  // -------------------------------------------------------------------------------------------------------- settings

  const readSettings = async () => ({
    agent_app: (await store.getSetting('agent_app')) || defaultAgentApp,
    agent_apps: agentApps,
    research_app: (await store.getSetting('research_app')) || defaultResearchApp,
    research_apps: researchApps,
    biz_environment: (await useBiz()).environment,
    biz_environments: oauth.biz.environment === 'custom' ? ['custom'] : Object.keys(bizEnvironments()),
    clickup_links: (await store.getSetting('clickup_links')) || defaultClickupLinks,
    clickup_link_targets: clickupLinkTargets,
    linear_links: (await store.getSetting('linear_links')) || defaultLinearLinks,
    // The design tools the Design agent works in (design.js): `{ id, kind, name, server, url, notes }` each.
    design_tools: readDesignTools(await store.getSetting('design_tools')),
    design_tool_kinds: designToolKinds,
    design_tool_servers: defaultDesignServers,
    stale_days: await staleDaysSetting(store),
    // Where pm's own repository is on the Mac, which the apps' "Update available" installs from (through pm agent), or null.
    pm_repo: (await store.getSetting('pm_repo')) || null
  });
  // How each person has the apps set up: theirs alone, so one setting per person (see ../preferences.js).
  v1.get('/preferences', async (req, res) => res.json(await readPreferences(store, req.authUserId)));
  v1.patch('/preferences', async (req, res) => {
    const { collapsed_sections: sections, terminal_app: terminal, editor_app: editor, task_preview: preview, saved_views: views, include_email: includeEmail, email_query: emailQuery, google_accounts: googleAccounts, pinned_projects: pinned } = req.body || {};
    const changes = {};
    if (sections !== undefined) {
      if (!Array.isArray(sections) || sections.some((name) => !sidebarSections.includes(name))) fail(400, `collapsed_sections must be a list of ${sidebarSections.join(', ')}`);
      changes.collapsed_sections = sidebarSections.filter((name) => sections.includes(name));
    }
    if (terminal !== undefined) {
      if (!terminalApps.includes(terminal)) fail(400, `terminal_app must be one of ${terminalApps.join(', ')}`);
      changes.terminal_app = terminal;
    }
    if (editor !== undefined) {
      if (!editorApps.includes(editor)) fail(400, `editor_app must be one of ${editorApps.join(', ')}`);
      changes.editor_app = editor;
    }
    if (preview !== undefined) {
      // Some of the items, each true or false; the rest keep their choice.
      const listed = preview && typeof preview === 'object' && !Array.isArray(preview) ? Object.entries(preview) : null;
      if (!listed || listed.some(([item, shown]) => !taskPreviewItems.includes(item) || typeof shown !== 'boolean')) fail(400, `task_preview must set some of ${taskPreviewItems.join(', ')} to true or false`);
      changes.task_preview = taskPreviewOf({ ...taskPreviewOf((await readPreferences(store, req.authUserId)).task_preview), ...preview });
    }
    if (pinned !== undefined) {
      if (!Array.isArray(pinned) || pinned.length > 30 || !pinned.every((id) => Number.isInteger(id) && id > 0)) fail(400, 'pinned_projects must be a list of up to 30 project ids');
      changes.pinned_projects = [...new Set(pinned)];
    }
    if (views !== undefined) {
      // The whole list, replaced: a view is added, renamed or removed by sending the list as it should now be.
      const checked = cleanSavedViews(views, () => randomUUID().slice(0, 8));
      if (checked.error) fail(400, checked.error);
      changes.saved_views = checked.views;
    }
    if (includeEmail !== undefined || googleAccounts !== undefined) {
      const known = await store.listAccounts({ provider: 'google' });
      const use = googleUseOf(await rawPreferences(store, req.authUserId));
      // include_email: email on (or off) for every Google account.
      if (includeEmail !== undefined) {
        if (typeof includeEmail !== 'boolean') fail(400, 'include_email must be true or false');
        for (const account of known) use[account.id] = { ...use[account.id], email: includeEmail };
        changes.include_email = includeEmail;
      }
      // google_accounts: { "<id>": { calendar, email, email_client } }, some of them; the rest keep their choice.
      if (googleAccounts !== undefined) {
        if (!googleAccounts || typeof googleAccounts !== 'object' || Array.isArray(googleAccounts)) fail(400, 'google_accounts must say, for some Google account ids, { calendar, email, email_client }');
        for (const [id, choice] of Object.entries(googleAccounts)) {
          if (!known.some((account) => String(account.id) === id)) fail(404, `No connected Google account ${id}`);
          if (!choice || typeof choice !== 'object' || Object.entries(choice).some(([key, value]) => (key === 'email_client' ? !emailClients.includes(value) : !['calendar', 'email'].includes(key) || typeof value !== 'boolean'))) {
            fail(400, `Each Google account takes calendar and email as true or false, and email_client as one of ${emailClients.join(', ')}`);
          }
          use[id] = { ...use[id], ...choice };
        }
      }
      changes.google_accounts = use;
    }
    if (emailQuery !== undefined) {
      if (typeof emailQuery !== 'string' || emailQuery.length > 200) fail(400, 'email_query must be a Gmail search of at most 200 characters');
      // Blank goes back to the default (the Primary tab of the inbox).
      changes.email_query = emailQuery.trim() || null;
    }
    if (Object.keys(changes).length) await savePreferences(store, req.authUserId, changes);
    res.json(await readPreferences(store, req.authUserId));
  });
  v1.get('/settings', async (req, res) => res.json(await readSettings()));
  v1.patch('/settings', async (req, res) => {
    if (req.body?.agent_app !== undefined) {
      if (!agentApps.includes(req.body.agent_app)) fail(400, `agent_app must be one of ${agentApps.join(', ')}`);
      await store.setSetting('agent_app', req.body.agent_app);
    }
    if (req.body?.research_app !== undefined) {
      if (!researchApps.includes(req.body.research_app)) fail(400, `research_app must be one of ${researchApps.join(', ')}`);
      await store.setSetting('research_app', req.body.research_app);
    }
    // Which Biz to connect to. Accounts and ties made against the other one mean nothing here, so switching asks first
    // (`force`) and clears them.
    if (req.body?.biz_environment !== undefined) {
      if (!Object.hasOwn(bizEnvironments(), req.body.biz_environment)) fail(400, `biz_environment must be one of ${Object.keys(bizEnvironments()).join(', ')}`);
      if ((await useBiz()).environment === 'custom') fail(409, 'BIZ_WEB_URL and BIZ_INTERNAL_URL are set in .env, so that Biz is used. Remove them to choose here');
      const current = oauth.biz.environment;
      if (req.body.biz_environment !== current) {
        const connected = await store.listAccounts({ provider: 'biz' });
        const tied = (await store.listClients({ status: 'all' })).filter((client) => client.biz_client_id).length;
        if ((connected.length || tied) && req.body.force !== true) {
          fail(409, `Switching to ${req.body.biz_environment} Biz disconnects your Biz account${tied ? ` and unties ${tied} ${tied === 1 ? 'client' : 'clients'}` : ''}, since ids differ between them. Confirm to go ahead`);
        }
        for (const account of connected) await store.deleteAccount(account.id);
        await store.clearBizTies();
        await store.setSetting('biz_oauth_client', '');
      }
      await store.setSetting('biz_environment', req.body.biz_environment);
    }
    if (req.body?.stale_days !== undefined) {
      const days = Number(req.body.stale_days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) fail(400, 'stale_days must be a whole number of days from 1 to 3650');
      await store.setSetting('stale_days', String(days));
    }
    // The whole list, replaced: a tool is added, changed or removed by sending the list as it should now be.
    if (req.body?.design_tools !== undefined) {
      const checked = cleanDesignTools(req.body.design_tools, () => randomUUID().slice(0, 8));
      if (checked.error) fail(400, checked.error);
      await store.setSetting('design_tools', JSON.stringify(checked.tools));
    }
    if (req.body?.pm_repo !== undefined) await store.setSetting('pm_repo', repoPathInput(req.body.pm_repo));
    for (const name of ['clickup_links', 'linear_links']) {
      if (req.body?.[name] === undefined) continue;
      if (!clickupLinkTargets.includes(req.body[name])) fail(400, `${name} must be one of ${clickupLinkTargets.join(', ')}`);
      await store.setSetting(name, req.body[name]);
    }
    res.json(await readSettings());
  });
}
