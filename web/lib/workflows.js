/**
 * The Workflows, in one list: what the palette offers, what the buttons on other pages say and where they go. A new Workflow is one
 * line here (and its page), so the palette, the pages and the docs say the same thing. `group` is where the palette lists it: `Create`
 * (starts something) or `Commands` (opens a routine).
 */
export const workflows = [
  { key: 'start-of-week', label: 'Start of Week', hint: 'Look ahead at the week, settle what needs you, then plan it', href: '/workflows/start-of-week', words: 'monday kickoff week ahead plan overbooked retainer follow up due', group: 'Commands' },
  { key: 'new-meeting', label: 'New Meeting', hint: 'Start a note for a meeting', href: '/workflows/meeting', words: 'agenda call notes', group: 'Create' },
  { key: 'scope-project', label: 'Scope a Project', hint: 'AI proposes a new project from a brief', href: '/workflows/scope', words: 'brief email transcript call estimate milestones proposal plan project tasks', group: 'Create' },
  { key: 'meeting-followup', label: 'Meeting Follow-up', hint: 'Go through a meeting\'s action items and draft a recap', href: '/workflows/meeting/follow-up', words: 'action items tasks recap email notes after call', group: 'Create' },
  { key: 'client-pause', label: 'Hand Off or Pause a Client', hint: 'Going away or handing a client over: decide each open task', href: '/workflows/client-pause', words: 'away holiday vacation leave pause handover hand over cover status note', group: 'Create' },
  { key: 'onboard-client', label: 'Onboard Client', hint: 'Set up a new client or project', href: '/workflows/onboarding', words: 'onboarding setup', group: 'Create' },
  { key: 'wrap-up', label: 'Wrap Up a Merged PR', hint: 'Finish the task, record what shipped, tell the client', href: '/workflows/wrap-up', words: 'wrap up merged release shipped outcome client update done close', group: 'Create' },
  { key: 'sweep-follow-ups', label: 'Sweep Follow-ups', hint: 'Chase, snooze or close what you are waiting on', href: '/workflows/waiting-sweep', words: 'waiting follow up chase nudge overdue client hold workflow', group: 'Create' }
];

export const workflowByKey = (key) => workflows.find((item) => item.key === key) || null;

/** The Workflows the palette lists in `group`, as palette items. */
export const workflowItems = (group) => workflows.filter((item) => item.group === group).map(({ group: _group, ...item }) => item);
