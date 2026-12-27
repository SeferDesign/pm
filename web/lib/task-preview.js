// What a task's row can show, which each person turns on or off (Settings → Account → Appearance → Tasks → Preview). Saved with the
// person at the server (`task_preview` in /preferences, api/src/preferences.js), so the web app and the Apple apps agree. All on by default but client and source.

/** [key, name, what it shows], in the order the settings list them. */
export const taskPreviewItems = [
  ['agent', 'Agent status', 'An icon when an AI agent is working on the task, or is waiting for you.'],
  ['pull_request', 'Pull request', 'An icon when the task has a pull request, red when its checks or review need attention.'],
  ['client', 'Client', 'The client the task is for.'],
  ['project', 'Project', 'The project the task belongs to.'],
  ['source', 'Source', 'Where the task comes from: pm, GitHub, ClickUp, Linear, Jira or Bitbucket.'],
  ['source_logo', 'Source logos', "Show each source's own logo. Off, a plain icon."],
  ['assigned', 'Assigned to you', 'Who put the task on your list, in Needs Me.'],
  ['dates', 'Dates', 'The day it is planned for, when it is due, and how long it has sat idle.']
];

// A calm row leaves these out until they are turned on (as api/src/preferences.js).
const off = ['client', 'source'];

/** Every item with its choice (the default unless one was made), from whatever the server sent. */
export const previewOf = (saved) => Object.fromEntries(taskPreviewItems.map(([key]) => [key, typeof saved?.[key] === 'boolean' ? saved[key] : !off.includes(key)]));
