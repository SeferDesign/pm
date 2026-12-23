// Design: a task that is design work (a screen, a logo, a component, a mockup). The design tools you connect in Settings (Doop, Figma, any
// other design app that has an MCP server) are what the AI works in. `pm agent` runs it in the background on the Mac (`claude -p`, with those
// tools and web search, no files or commands), and when it is done a summary of what it made, with links, is posted as a comment on the
// task, mentioning you, and the task moves to In Review (research.js does the posting, as it does for research).
import { fenced, taskMarkdown } from './launch.js';
import { conversationPrompt } from './research.js';

/** What a design tool is: Doop and Figma have their own logos and defaults; anything else with an MCP server is `other`. */
export const designToolKinds = ['doop', 'figma', 'other'];
/** The name Claude Code gives a tool's MCP server unless it was told another (`claude mcp list` shows it). */
export const defaultDesignServers = { doop: 'doop', figma: 'claude.ai Figma' };
export const maxDesignTools = 12;

const limits = { name: 60, server: 100, url: 500, notes: 600 };

/** What a tool's server is called to Claude Code's tool permissions: letters, digits, `_` and `-`, anything else becomes `_`. */
export const serverKey = (server) => String(server || '').trim().replace(/[^A-Za-z0-9_-]/g, '_');

const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * The connected design tools as saved: `{ id, kind, name, server, url, notes }` for each. `url` is where the instance lives (for a local
 * Doop, its address); `server` is the MCP server's name in Claude Code. Returns `{ tools }` or `{ error }`.
 */
export function cleanDesignTools(value, makeId) {
  if (!Array.isArray(value)) return { error: 'design_tools must be a list of design tools' };
  if (value.length > maxDesignTools) return { error: `At most ${maxDesignTools} design tools` };
  const tools = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: 'Each design tool needs a kind, a name and a server' };
    const kind = item.kind ?? 'other';
    if (!designToolKinds.includes(kind)) return { error: `A design tool's kind must be one of ${designToolKinds.join(', ')}` };
    const name = clip(item.name, limits.name) || (kind === 'other' ? '' : kind === 'doop' ? 'Doop' : 'Figma');
    if (!name) return { error: 'A design tool needs a name' };
    const server = clip(item.server, limits.server) || defaultDesignServers[kind] || '';
    if (!server) return { error: `${name} needs the name of its MCP server in Claude Code (\`claude mcp list\` shows it)` };
    const url = clip(item.url, limits.url);
    if (url && !/^https?:\/\/\S+$/i.test(url)) return { error: `${name}'s address must start with http:// or https://` };
    const id = clip(item.id, 40) || makeId();
    if (tools.some((other) => other.id === id)) return { error: 'Two design tools have the same id' };
    tools.push({ id, kind, name, server, url: url || null, notes: clip(item.notes, limits.notes) || null });
  }
  return { tools };
}

/** The saved list (a JSON setting), or none. */
export function readDesignTools(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** The part of a tool that task pages need: whether there are any, and what to call them. */
export const designToolSummary = (tools) => tools.map(({ id, kind, name }) => ({ id, kind, name }));

const howToWork = [
  'It is a design task, not a coding one: do the work in the connected design tools listed below (create or edit the frames, components, pages or files there), and do not write code or change any other files.',
  'Look at what already exists in those tools first (canvases, files, design tokens, components and style guides) and follow it rather than starting from nothing.',
  'Your whole reply is posted as a comment on the task, so write it as Markdown: start with a short summary of what you made or decided, then a link to each canvas, frame or file you made or changed, then anything the owner should check or decide, and add no preface or sign-off.',
  'If the task is ambiguous, say what you assumed. If part of it cannot be done in these tools, say which part.'
].join(' ');

/** The connected tools as a prompt lists them. */
function toolsSection(tools) {
  const lines = tools.map((tool) => {
    const parts = [`- **${tool.name}** (${tool.kind === 'other' ? 'a design tool' : tool.kind === 'doop' ? 'a Doop design canvas' : 'Figma'}; its tools are the MCP server "${tool.server}")`];
    if (tool.url) parts.push(`  Address: ${tool.url}`);
    if (tool.notes) parts.push(`  Notes from the owner:\n${fenced(tool.notes).replace(/^/gm, '  ')}`);
    return parts.join('\n');
  });
  return `## The design tools connected\n\n${lines.join('\n')}`;
}

/** What the AI is asked: the task as a document, the tools it may use, and how to answer. Its whole reply becomes the comment. */
export function designPrompt(task, tools) {
  return `> Do this design task for me. ${howToWork}\n\n${toolsSection(tools)}\n\n${taskMarkdown(task)}\n`;
}

/** The same when you replied to the AI on a design task: it goes on working in the tools, from the conversation so far and your message. */
export function designReplyPrompt(task, tools, conversation) {
  const opening = `> You are continuing a conversation on a design task. Do what the latest message below asks, making the changes in the design tools; if it only asks a question, answer it. Earlier messages of yours link to what you made: change that rather than starting again. ${howToWork}`;
  return conversationPrompt(`${opening}\n\n${toolsSection(tools)}`, task, conversation);
}
