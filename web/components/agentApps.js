import { cn } from '../lib/utils.js';

/** The apps an agent can start in, as the API lists them (`agent_apps`). T3 is the only one pm follows afterwards. */
export const agentAppLabels = { t3: 'T3 Code', claude: 'Claude Code', codex: 'Codex' };

export const agentAppDescriptions = {
  t3: 'A thread in the T3 Code app, in a new worktree',
  claude: 'The claude command in a terminal tab, in a new worktree',
  codex: 'The codex command in a terminal tab, in a new worktree'
};

/** The apps a research agent can run in (`research_apps`): it looks a task up and comments the answer on it. */
export const researchAppLabels = { claude: 'Claude' };

/** The coding and research apps' own logos. Claude Code stands for Claude too, so both use Claude's mark. */
const icons = { t3: <AppIcon app="t3" />, claude: <AppIcon app="claude" />, codex: <AppIcon app="codex" /> };

/** Options for a RichSelect: each app with its icon, and optionally a first one that follows another setting. */
export function agentAppOptions(first) {
  const apps = Object.entries(agentAppLabels).map(([value, label]) => ({ value, label, icon: icons[value] }));
  return first ? [first, ...apps] : apps;
}

/** Options for a RichSelect of the research apps, and optionally a first one that follows another setting. */
export function researchAppOptions(first) {
  const apps = Object.entries(researchAppLabels).map(([value, label]) => ({ value, label, icon: icons[value] }));
  return first ? [first, ...apps] : apps;
}

/**
 * An app's own logo, from /images/apps: the official SVG where the app publishes one (VS Code's icon pack, Zed's and T3 Code's
 * repositories, Claude's and Codex's marks) and its app icon (PNG) where it does not (Rex, Ghostty, iTerm 2, Terminal). Zed's mark
 * is black, so it is flipped on a dark theme.
 */
export function AppIcon({ app, className }) {
  return <img src={`/images/apps/${app}${svgApps.includes(app) ? '.svg' : '.png'}`} alt="" aria-hidden="true" className={cn('size-4 shrink-0', app === 'zed' && 'dark:invert', className)} />;
}
const svgApps = ['zed', 'vscode', 't3', 'claude', 'codex'];

/** Where "Open in terminal" opens (and where Claude Code and Codex run), as the API lists them (`terminal_apps`). Saved per person. */
export const terminalAppLabels = { rex: 'Rex', ghostty: 'Ghostty', iterm: 'iTerm 2', terminal: 'Terminal' };
export const terminalAppIcons = { rex: <AppIcon app="rex" />, ghostty: <AppIcon app="ghostty" />, iterm: <AppIcon app="iterm2" />, terminal: <AppIcon app="terminal" /> };

/** What "Open in editor" opens, as the API lists them (`editor_apps`). Saved per person. */
export const editorAppLabels = { zed: 'Zed', vscode: 'VS Code' };
export const editorAppIcons = { zed: <AppIcon app="zed" />, vscode: <AppIcon app="vscode" /> };
