// The sources tasks come from, as their pages list them: how each is set up, and what state it is in.
export const sourceSetup = {
  github: 'Connect a GitHub account (or set GITHUB_TOKEN), then add repositories to projects.',
  clickup: 'Connect a ClickUp account (or set CLICKUP_API_TOKEN), then add lists to projects.',
  linear: 'Connect a Linear account (or set LINEAR_API_KEY), then add teams to projects.',
  jira: 'Connect a Jira account, then add Jira projects to projects.',
  bitbucket: 'Connect a Bitbucket account, then add repositories to projects. Read-only.'
};

/** The badge a source wears. */
export const sourceStatus = (configured, run) => (!configured ? { variant: 'warning', text: 'Not set up' }
  : run && !run.ok ? { variant: 'danger', text: 'Problem' } : { variant: 'success', text: 'Ready' });
