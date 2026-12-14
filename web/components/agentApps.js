import { Bot, Code, Ghost, Sparkles, SquareTerminal, Terminal, Zap } from 'lucide-react';

/** The apps an agent can start in, as the API lists them (`agent_apps`). T3 is the only one pm follows afterwards. */
export const agentAppLabels = { t3: 'T3 Code', claude: 'Claude Code', codex: 'Codex' };

export const agentAppDescriptions = {
  t3: 'A thread in the T3 Code app, in a new worktree',
  claude: 'The claude command in a terminal tab, in a new worktree',
  codex: 'The codex command in a terminal tab, in a new worktree'
};

const icons = { t3: <Bot />, claude: <Sparkles />, codex: <SquareTerminal /> };

/** Options for a RichSelect: each app with its icon, and optionally a first one that follows another setting. */
export function agentAppOptions(first) {
  const apps = Object.entries(agentAppLabels).map(([value, label]) => ({ value, label, icon: icons[value] }));
  return first ? [first, ...apps] : apps;
}

/** Where "Open in Terminal" opens (and where Claude Code and Codex run), as the API lists them (`terminal_apps`). Saved per person. */
export const terminalAppLabels = { rex: 'Rex', ghostty: 'Ghostty', iterm: 'iTerm 2', terminal: 'Terminal' };
export const terminalAppIcons = { rex: <SquareTerminal />, ghostty: <Ghost />, iterm: <Terminal />, terminal: <Terminal /> };

/** What "Open in editor" opens, as the API lists them (`editor_apps`). Saved per person. */
export const editorAppLabels = { zed: 'Zed', vscode: 'VS Code' };
export const editorAppIcons = { zed: <Zap />, vscode: <Code /> };
