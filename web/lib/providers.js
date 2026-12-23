// The services pm connects accounts to, in the order they are offered: what each is called and what pm does with it.
export const providerInfo = {
  github: { label: 'GitHub', reads: 'Open issues and pull requests.', env: 'GITHUB_TOKEN (or `gh auth token`)', prefix: 'GITHUB' },
  clickup: { label: 'ClickUp', reads: 'Open tasks in the lists you follow.', env: 'CLICKUP_API_TOKEN', prefix: 'CLICKUP' },
  linear: { label: 'Linear', reads: 'Open issues in the teams and projects you follow.', env: 'LINEAR_API_KEY', prefix: 'LINEAR' },
  jira: { label: 'Jira', reads: 'Open issues in the Jira projects you follow.', env: null, prefix: 'JIRA' },
  bitbucket: { label: 'Bitbucket', reads: 'Open pull requests and issues. Read-only.', env: null, prefix: 'BITBUCKET' },
  google: { label: 'Google', reads: 'Your calendars, for planning, and Gmail, for Needs Me.', env: null, prefix: 'GOOGLE' },
  biz: { label: 'Biz', reads: 'Your clients. Nothing is written to Biz.', env: null, prefix: 'BIZ' }
};
