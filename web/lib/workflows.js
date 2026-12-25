/**
 * The Workflows, in one list: what the palette offers, what the buttons on other pages say and where they go. A new Workflow is one
 * line here (and its page), so the palette, the pages and the docs say the same thing. `group` is where the palette lists it.
 */
export const workflows = [
  { key: 'new-meeting', label: 'New Meeting', href: '/workflows/meeting', words: 'agenda call notes', group: 'Actions' },
  { key: 'scope-project', label: 'Scope a project', href: '/workflows/scope', words: 'brief email transcript call estimate milestones proposal plan project tasks', group: 'Actions' },
  { key: 'meeting-followup', label: 'Meeting Follow-up', href: '/workflows/meeting/follow-up', words: 'action items tasks recap email notes after call', group: 'Actions' },
  { key: 'client-pause', label: 'Hand Off or Pause a Client', href: '/workflows/client-pause', words: 'away holiday vacation leave pause handover hand over cover status note', group: 'Actions' },
  { key: 'add-client', label: 'Add client', href: '/clients/new', words: 'new onboard onboarding setup', group: 'Actions' },
  { key: 'wrap-up', label: 'Wrap Up a Merged PR', href: '/workflows/wrap-up', words: 'wrap up merged release shipped outcome client update done close', group: 'Actions' },
  { key: 'sweep-follow-ups', label: 'Follow-ups', href: '/workflows/waiting-sweep', words: 'waiting follow up chase nudge overdue client hold workflow', group: 'Actions' }
];

export const workflowByKey = (key) => workflows.find((item) => item.key === key) || null;

/** The Workflows the palette lists in `group`, as palette items. */
export const workflowItems = (group) => workflows.filter((item) => item.group === group).map(({ group: _group, ...item }) => item);
