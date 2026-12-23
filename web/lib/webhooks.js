// How to set up live updates (webhooks) at each source, shared by the setup box on each source card and the help section.
export const webhookHelp = {
  github: {
    title: 'GitHub',
    who: 'Someone with admin access to the repository (or its organisation).',
    steps: [
      'Press "Set up live updates" on the GitHub card. The secret is shown once, with the URL.',
      'On GitHub, open the repository (or the organisation, to cover every repository): Settings → Webhooks → Add webhook.',
      'Paste the URL as the Payload URL and set the content type to application/json.',
      'Paste the secret into Secret.',
      'Choose "Let me select individual events" and tick Issues, Pull requests, Pull request reviews, Issue comments, Check runs and Statuses. Save.'
    ],
    note: 'One webhook per repository, or one for the organisation.'
  },
  linear: {
    title: 'Linear',
    who: 'A Linear workspace admin.',
    steps: [
      'Press "Create in Linear" on the Linear card.',
      'pm adds the webhooks itself. Accounts connected earlier need reconnecting under Accounts.',
      'If Linear refuses, reconnect as an admin, or add it by hand: in Linear, Settings → API → Webhooks → New webhook, paste the card’s URL, tick Issues and Comments and save.',
      'Paste Linear’s signing secret into the Linear card and press "Save secret".'
    ],
    note: 'Safe to press again.'
  },
  clickup: {
    title: 'ClickUp',
    who: 'Anyone who can reach the workspace with a connected ClickUp account.',
    steps: [
      'Connect ClickUp under Accounts.',
      'Press "Create in ClickUp" on the ClickUp card.',
      'pm adds the webhooks itself.'
    ],
    note: 'Press it once: each press adds another webhook.'
  },
  jira: {
    title: 'Jira',
    who: 'A Jira administrator.',
    steps: [
      'Press "Set up live updates" on the Jira card. The secret is shown once, with the URL.',
      'In Jira: Settings → System → WebHooks → Create a WebHook.',
      'Paste the URL, and paste the secret into Secret.',
      'Tick the Issue events (created, updated, deleted) and Comment events, and save.'
    ],
    note: 'Jira Cloud only.'
  }
};

/** True for an address the sources cannot reach from the internet: localhost, a .loc name, or a private network address. */
export function isLocalUrl(url) {
  try {
    const { hostname } = new URL(url);
    return hostname === 'localhost' || hostname.endsWith('.loc') || hostname.endsWith('.local') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname) || hostname === '[::1]';
  } catch {
    return false;
  }
}
