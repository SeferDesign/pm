// How to set up live updates (webhooks) at each source, shared by the setup box on each source card and the help section.
export const webhookHelp = {
  github: {
    title: 'GitHub',
    who: 'Someone with admin access to the repository (or its organisation).',
    steps: [
      'Press "Set up live updates" on the GitHub card to make a signing secret. pm shows it once, with the URL to send webhooks to.',
      'On GitHub, open the repository (or the organisation, to cover every repository): Settings → Webhooks → Add webhook.',
      'Paste the URL as the Payload URL and set the content type to application/json.',
      'Paste the secret into Secret.',
      'Choose "Let me select individual events" and tick Issues, Pull requests, Pull request reviews, Issue comments, Check runs and Statuses. Save.'
    ],
    note: 'One webhook per repository, or one for the organisation. pm reads only the repository an event names.'
  },
  linear: {
    title: 'Linear',
    who: 'A Linear workspace admin.',
    steps: [
      'Press "Create in Linear" on the Linear card (or run `pm webhooks linear --create`).',
      'pm adds a webhook to each workspace your connected accounts reach, for every public team (Issues, Comments and Projects), with a signing secret it chooses. Nothing else to do. It also does this by itself when you connect a Linear account (the sign-in asks for admin access for it); an account connected earlier needs reconnecting under Accounts.',
      'If Linear refuses (only a workspace admin can add one through its API), reconnect the account or add it by hand: copy the URL from the card, then in Linear go to Settings → API → Webhooks → New webhook, paste it, tick Issues and Comments and save.',
      'Linear then shows a signing secret: paste it into the "Signing secret from Linear" box on the Linear card and press "Save secret".'
    ],
    note: 'Pressing the button again makes no second webhook: pm finds the one that is there.'
  },
  clickup: {
    title: 'ClickUp',
    who: 'Anyone who can reach the workspace with a connected ClickUp account.',
    steps: [
      'ClickUp has no screen for webhooks, so pm makes them. Connect your ClickUp account under Accounts first.',
      'Press "Create in ClickUp" on the ClickUp card (or run `pm webhooks clickup --create`).',
      'pm adds one webhook to each workspace your connected accounts can see and keeps the secret ClickUp returns for each. Nothing else to do.'
    ],
    note: 'Pressing it again adds another webhook, so press it once per setup.'
  },
  jira: {
    title: 'Jira',
    who: 'A Jira administrator.',
    steps: [
      'Press "Set up live updates" on the Jira card to make a signing secret. pm shows it once, with the URL to send webhooks to.',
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
