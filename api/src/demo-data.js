// Made-up clients, projects, tasks and notes for the local stack (DEMO_DATA, on by default there), so it is never a copy of anyone's real
// work and no account has to be connected: every screen has something on it, and a screenshot taken from it shows nothing private.
// It runs on the first start of an empty demo database and again after `npm run local -- demo reset`, with days counted from today, so
// "overdue", "due today" and "next week" are always true. Nothing here is read from, or sent to, GitHub, ClickUp or Linear.

import { saveSchedule, scheduleInput } from './schedules.js';
import { deflateSync } from 'node:zlib';
import { decisionFrom } from './decisions.js';
import { newImageToken } from './images.js';
import { researchComment } from './research.js';

const addDays = (day, days) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

const clients = [
  { slug: 'harbor-pine', name: 'Harbor & Pine Co.', color: '#2f7d6d', retainer_hours: 20, retainer_period: 'monthly' },
  { slug: 'northwind-studio', name: 'Northwind Studio', color: '#4f6bd8', retainer_hours: null, retainer_period: 'monthly' },
  { slug: 'lumen-health', name: 'Lumen Health', color: '#d9822b', retainer_hours: 10, retainer_period: 'monthly' }
];

const projects = [
  { client: 'harbor-pine', slug: 'shop', name: 'Online shop', github_repos: ['harborpine/shop'], description: 'The storefront: catalog, cart and checkout.' },
  { client: 'harbor-pine', slug: 'brand-site', name: 'Brand site', description: 'Marketing pages and the journal.' },
  { client: 'northwind-studio', slug: 'portfolio', name: 'Portfolio redesign', github_repos: ['northwind/portfolio'], description: 'A new portfolio, ready for the spring launch.' },
  { client: 'northwind-studio', slug: 'newsletter', name: 'Newsletter', description: 'Templates and the sending pipeline.' },
  { client: 'lumen-health', slug: 'booking-app', name: 'Booking app', github_repos: ['lumenhealth/booking'], description: 'Patients book and move appointments.' },
  { client: 'lumen-health', slug: 'patient-portal', name: 'Patient portal', description: 'Records, invoices and messages.' },
  // Tasks that live in pm itself (SDC-288): no source behind them, identifiers from the project's key.
  { client: 'lumen-health', slug: 'intake-forms', name: 'Intake forms', task_key: 'INT', description: 'Digital forms patients fill in before their first visit.' }
];

// due: days from today (negative is overdue); state: open | active | done; mine: assigned to you (listed under Needs Me); sleep: snoozed for this many days
const tasks = [
  { project: 'shop', source: 'github', scope: 'harborpine/shop', id: 'harborpine/shop#41', title: 'Checkout fails when a discount code has a space', due: -2, priority: 'urgent', labels: ['bug', 'checkout'], mine: true, by: 'jamie-r', comments: 3, hours: 5,
    body: 'Customers paste codes with a trailing space and get **"Code not valid"**.\n\n- Trim the code before looking it up\n- Add a test for it\n- Check the same on the cart page' },
  { project: 'shop', source: 'github', scope: 'harborpine/shop', id: 'harborpine/shop#44', title: 'Show stock levels on the product page', due: 3, labels: ['enhancement'], hours: 20 },
  { project: 'shop', source: 'github', scope: 'harborpine/shop', id: 'harborpine/shop#47', title: 'Add Apple Pay at checkout', due: 12, labels: ['enhancement', 'payments'], state: 'active', status: 'open', hours: 2, sleep: 7 },
  { project: 'shop', source: 'github', scope: 'harborpine/shop', id: 'harborpine/shop#52', title: 'Fix the shipping estimate on mobile', kind: 'pr', due: 0, labels: ['bug'], checks: 'passing', mergeable: 'mergeable', head: 'fix-shipping-estimate', hours: 3, mine: true, by: 'jamie-r' },
  { project: 'shop', source: 'github', scope: 'harborpine/shop', id: 'harborpine/shop#53', title: 'Upgrade the payments SDK', kind: 'pr', due: null, labels: ['dependencies'], checks: 'failing', mergeable: 'mergeable', head: 'payments-sdk-5', hours: 30 },
  { project: 'brand-site', source: 'clickup', scope: 'harbor-pine/brand', id: 'cu-86a1b2c', title: 'Write the spring journal post', due: 1, priority: 'high', status: 'in progress', state: 'active', hours: 4, sleep: 3 },
  { project: 'brand-site', source: 'clickup', scope: 'harbor-pine/brand', id: 'cu-86a1b3d', title: 'Replace the hero photo on the home page', due: 6, priority: 'normal', status: 'to do', hours: 12, waiting: { on: 'Jamie', days: -1, since: 96 } },
  { project: 'brand-site', source: 'clickup', scope: 'harbor-pine/brand', id: 'cu-86a1b4e', title: 'Audit page speed and compress images', due: -5, priority: 'normal', status: 'to do', hours: 50 },
  { project: 'brand-site', source: 'clickup', scope: 'harbor-pine/brand', id: 'cu-86a1b5f', title: 'Set up the 2027 content calendar', due: 20, priority: 'low', status: 'future', hours: 70 },
  { project: 'portfolio', source: 'linear', scope: 'northwind', id: 'NW-18', title: 'Case study layout for the three featured projects', due: 2, priority: 'high', status: 'In Progress', state: 'active', hours: 6, mine: true, by: 'Priya Nair', agent: true },
  { project: 'portfolio', source: 'linear', scope: 'northwind', id: 'NW-21', title: 'Dark mode for the gallery', due: 9, priority: 'normal', status: 'Backlog', hours: 18 },
  { project: 'portfolio', source: 'linear', scope: 'northwind', id: 'NW-23', title: 'Contact form spam protection', due: 4, priority: 'normal', status: 'Todo', hours: 9 },
  { project: 'portfolio', source: 'github', scope: 'northwind/portfolio', id: 'northwind/portfolio#9', title: 'Lazy-load the gallery images', kind: 'pr', due: null, checks: 'pending', mergeable: 'mergeable', head: 'lazy-gallery', hours: 1 },
  { project: 'newsletter', source: 'linear', scope: 'northwind', id: 'NW-30', title: 'Plain-text version of the monthly template', due: -1, priority: 'low', status: 'Todo', hours: 26 },
  { project: 'newsletter', source: 'linear', scope: 'northwind', id: 'NW-31', title: 'Unsubscribe page redesign', due: 15, priority: 'low', status: 'Backlog', hours: 40 },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#112', title: 'Reminders go out an hour late in daylight saving time', due: 0, priority: 'urgent', labels: ['bug', 'notifications'], hours: 8, comments: 5,
    body: 'The SMS reminder is scheduled in UTC and shifted by a fixed offset.\n\nSteps:\n1. Book an appointment for 9:00 on the Monday after the clocks change\n2. The reminder arrives at 9:00 instead of 8:00\n\nUse the clinic\'s time zone when scheduling.' },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#118', title: 'Let patients move an appointment without calling', due: 7, labels: ['enhancement'], state: 'active', hours: 3, sleep: 1 },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#107', title: 'Confirmation email after booking', due: -1, labels: ['enhancement'], state: 'active', hours: 9, merged: 'https://github.com/lumenhealth/booking/pull/109' },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#121', title: 'Add rescheduling to the booking flow', kind: 'pr', due: null, checks: 'passing', mergeable: 'mergeable', head: 'reschedule-flow', hours: 2 },
  { project: 'patient-portal', source: 'clickup', scope: 'lumen/portal', id: 'cu-86c7d8e', title: 'Invoices page: download as PDF', due: 5, priority: 'normal', status: 'to do', hours: 15 },
  { project: 'patient-portal', source: 'clickup', scope: 'lumen/portal', id: 'cu-86c7d9f', title: 'Secure messaging: attachments', due: 11, priority: 'high', status: 'to discuss', hours: 22 },
  { project: 'patient-portal', source: 'clickup', scope: 'lumen/portal', id: 'cu-86c7e0a', title: 'Accessibility review of the sign-in flow', due: -3, priority: 'high', status: 'in progress', state: 'active', hours: 10, mine: true, by: 'Dana Whitfield' },
  // Made in pm: `assignees` (names), `parent` (an identifier), `blocked` (identifiers) and `thread` (comments, oldest first).
  { project: 'intake-forms', source: 'pm', id: 'INT-1', title: 'Map the questions on the current paper form', due: -1, priority: 'high', status: 'In progress', state: 'active', labels: ['research'], assignees: ['Demo Person'], hours: 3, mine: false,
    body: 'Photograph the paper form and list every question.\n\n- Which are required by law?\n- Which can be skipped for returning patients?',
    thread: [{ by: 'Demo Person', hours: 30, body: 'Clinic sent the scans, starting on this today.' }, { by: 'Priya Nair', hours: 5, body: 'Two of the questions are duplicates of the booking form. @Demo can we drop them?' },
      // A conversation with the AI on a task in pm: `@ai` asks, and its answer (no author: pm posts it) is named for whoever asked.
      { by: 'Demo Person', hours: 4, body: '@ai Which of these questions does the law require, and which could we skip for returning patients?' },
      { hours: 3, body: '@Demo Person\n\nThe AI replied:\n\n---\n\n**Required by law:** name, date of birth and a consent signature.\n\n**Safe to skip for returning patients:** address and emergency contact, if nothing has changed (ask them to confirm instead).\n\nSources: [Privacy rules for clinics](https://example.com/clinic-privacy).\n\n---\n\n_Start a reply with `@ai` to ask the AI more._' }] },
  { project: 'intake-forms', source: 'pm', id: 'INT-2', title: 'Design the form as one question per screen', due: 6, priority: 'normal', status: 'Open', labels: ['design'], hours: 20, blocked: ['INT-1'] },
  { project: 'intake-forms', source: 'pm', id: 'INT-3', title: 'Prototype the consent step', due: 9, status: 'Open', labels: ['design', 'legal'], parent: 'INT-2', assignees: ['Demo Person'], hours: 20 },
  { project: 'intake-forms', source: 'pm', id: 'INT-4', title: 'Autosave answers so a patient can come back later', due: null, status: 'Open', labels: ['enhancement'], hours: 44 },
  // A repeating task with a scheduled agent (SDC-320).
  { project: 'intake-forms', source: 'pm', id: 'INT-5', title: 'Weekly check of the clinic privacy rules', due: 2, status: 'Open', assignees: ['Demo Person'], hours: 20,
    body: 'Check whether the privacy rules for intake forms changed, and list what to update.', schedule: { repeat: { every: 1, unit: 'week' }, show_days: 3, agent: { type: 'research', time: '09:00' } } },
  // A research answered, then snoozed until yesterday: Needs Me lists it under Snooze ended, and its card keeps the answer (SDC-351).
  { project: 'intake-forms', source: 'pm', id: 'INT-6', title: 'Compare e-signature tools for the consent step', due: null, status: 'Open', labels: ['research'], assignees: ['Demo Person'], hours: 30, sleep: -1,
    body: 'The consent step needs a signature a patient can give on a phone. Compare a few tools on price and on what they keep.' },
  { project: 'shop', source: 'github', scope: 'harborpine/shop', id: 'harborpine/shop#38', title: 'Product reviews on the catalog', state: 'done', due: -9, labels: ['enhancement'], hours: 80 },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#101', title: 'Waiting list for full days', state: 'done', due: -12, hours: 70 }
];

// What an agent left on the task NW-18 (SDC-287): two screenshots, kept as pictures in the demo database, and links to other sites whose
// cards come from `demoLinkPreviews` below (no site is asked).
const demoLinks = [
  { url: 'https://figma.example.com/design/northwind-case-studies', title: 'Case study layouts in Figma' },
  { url: 'https://preview.example.com/northwind/case-studies', title: 'Preview of the case study page' },
  { url: 'https://canvas.example.com/notes/featured-projects', title: '' }
];
const demoCards = {
  'figma.example.com': { title: 'Northwind case studies — Figma', description: 'Three layouts for the featured projects: a wide hero, a two-column story and a gallery.', site: 'Figma', hue: [124, 92, 255] },
  'preview.example.com': { title: 'Case studies · Northwind Studio (preview)', description: 'The branch deployed for review: scroll through all three featured projects at any width.', site: 'Preview deployment', hue: [47, 125, 109] },
  'canvas.example.com': { title: 'Featured projects: notes and references', description: null, site: 'Canvas', hue: [217, 130, 43] }
};

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
};

/** A made-up picture of a web page as a PNG: a bar in `accent`, a headline block, lines of text and a few cards (so a screenshot of the demo has something to show). */
export function demoPicture(width, height, accent) {
  const pixels = Buffer.alloc((width * 4 + 1) * height);
  const paint = (x0, y0, w, h, [red, green, blue]) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y += 1) {
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x += 1) pixels.set([red, green, blue, 255], y * (width * 4 + 1) + 1 + x * 4);
    }
  };
  paint(0, 0, width, height, [247, 247, 244]);
  paint(0, 0, width, Math.round(height * 0.12), accent);
  paint(Math.round(width * 0.08), Math.round(height * 0.24), Math.round(width * 0.5), Math.round(height * 0.07), [34, 34, 38]);
  for (const line of [0, 1, 2]) paint(Math.round(width * 0.08), Math.round(height * (0.38 + line * 0.06)), Math.round(width * (0.62 - line * 0.1)), Math.round(height * 0.025), [200, 200, 196]);
  for (const card of [0, 1, 2]) paint(Math.round(width * (0.08 + card * 0.3)), Math.round(height * 0.64), Math.round(width * 0.26), Math.round(height * 0.26), card === 1 ? accent.map((value) => Math.min(255, value + 70)) : [226, 226, 221]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Link previews for the demo's made-up sites (`*.example.com` above), and the real thing for any other address: it answers the same two
 * questions as `createLinkPreviews` (link-previews.js).
 */
export function demoLinkPreviews(real) {
  return {
    async preview(address) {
      const url = (() => { try { return new URL(address); } catch { return null; } })();
      const card = url && demoCards[url.hostname];
      if (!card) return real.preview(address);
      return { url: url.href, title: card.title, description: card.description, image: `${url.origin}/og-image.png`, site: card.site };
    },
    async picture(address) {
      const url = (() => { try { return new URL(address); } catch { return null; } })();
      const card = url && demoCards[url.hostname];
      return card ? { type: 'image/png', data: demoPicture(640, 336, card.hue) } : real.picture(address);
    }
  };
}

/** Made-up attachments for the demo's ClickUp tasks (SDC-315), in place of asking ClickUp. The pictures are kept the first time they are asked for. */
export function demoClickupArtifacts(store, { apiUrl = (process.env.PUBLIC_API_URL || 'http://localhost:3000').replace(/\/+$/, '') } = {}) {
  let pictures = null;
  const keep = async () => Promise.all([['Journal post layout', 960, 600, [47, 125, 109]], ['Phone width', 360, 640, [217, 130, 43]]].map(async ([alt, width, height, accent]) => {
    const token = newImageToken();
    await store.createImage({ token, content_type: 'image/png', data: demoPicture(width, height, accent) });
    return { kind: 'image', url: `${apiUrl}/v1/images/${token}.png`, alt };
  }));
  return async (task) => {
    if (task.external_id !== 'cu-86a1b2c') return [];
    pictures ??= keep();
    return [
      ...await pictures,
      { kind: 'file', url: 'https://files.example.com/garden-walkthrough.mp4', title: 'garden-walkthrough.mp4', mimetype: 'video/mp4', size: 18_400_000 },
      { kind: 'file', url: 'https://files.example.com/spring-brief.pdf', title: 'Spring journal brief.pdf', mimetype: 'application/pdf', size: 245_000 },
      { kind: 'link', url: 'https://figma.example.com/design/northwind-case-studies', title: 'Journal layouts in Figma' }
    ];
  };
}

const notes = [
  { client: 'harbor-pine', title: 'Kickoff: online shop', content: '# Kickoff: online shop\n\n**Attendees:** Jamie, Robin\n\n## Decisions\n- Launch before the spring sale\n- Apple Pay after launch, not before\n\n## Follow-ups\n- [ ] Send the checkout flow for sign-off\n- [ ] Confirm the shipping zones\n' },
  { client: 'lumen-health', title: 'Weekly check-in', content: '# Weekly check-in\n\n- Reminders bug is the priority this week\n- Rescheduling goes to review on Thursday\n- Ask about the SMS provider\'s rate limits\n' },
  { client: null, title: 'Ideas', content: '# Ideas\n\n- A shared component library for the three web projects\n- Quarterly retainer summaries\n' }
];

const demoQuestion = `## Decision: Use the wide hero for the case studies?

The three featured projects now open with one large picture instead of a two-column intro.
Saying yes keeps the new layout; it is what the phone layout work is waiting on.

Options:
1. **Use the wide hero** (recommended): The project picture is what a visitor came to see.
2. **Keep two columns**: The summary stays visible without scrolling.`;

/** An agent's thread on a task, with the screenshots and links it left (they show under Artifacts). */
async function seedAgent(store, taskId, apiUrl) {
  const images = [];
  for (const [alt, width, height, accent] of [['Before: case study page', 960, 600, [130, 130, 136]], ['After: case study page', 960, 600, [79, 107, 216]], ['Phone width', 360, 640, [79, 107, 216]]]) {
    const token = newImageToken();
    await store.createImage({ token, content_type: 'image/png', data: demoPicture(width, height, accent) });
    images.push({ url: `${apiUrl}/v1/images/${token}.png`, alt });
  }
  await store.saveThreads([{ task_id: taskId, thread_id: 'demo-case-study', link: 'https://t3.example.com/thread/demo-case-study', title: 'Case study layout for the three featured projects', status: 'idle', reason: 'question', pending_requests: 0, pr_url: '', pr_state: '', images, links: demoLinks, question: decisionFrom(demoQuestion, images.slice(0, 2)) }]);
}

// The AI's research and design runs that ended, for a task's Agents section: what each did, line by line (SDC-286).
const runs = [
  { task: 'cu-86a1b2c', action: 'research', ok: true, minutes: 6, hours: 20, message: 'Posted the research as a comment on the task', steps: ['Searching the web: spring journal post ideas for a garden shop', 'Reading harborandpine.example.com/journal', 'Searching the web: seasonal planting guides 2027', 'Reading example.com/planting-guide', 'Searching the web: SEO length for blog posts'] },
  { task: 'INT-6', action: 'research', ok: true, minutes: 5, hours: 48, message: 'Posted the research as a comment on the task', steps: ['Searching the web: e-signature tools for clinic consent forms', 'Reading example.com/e-signature-guide'],
    reply: `**Draw the signature in the form itself.** A separate tool costs more and sends patients to another page.

| Option | Monthly | Keeps a signed copy |
| --- | --- | --- |
| Signature box in the form | $0 | In your own records |
| Hosted signing tool | $25 | At the vendor |

- Save the time and the consent wording with each signature.
- I assumed one signature per visit; [the signing guidance](https://example.com/e-signature-guide) says what to record.` },
  { task: 'NW-21', action: 'design', ok: false, minutes: 40, hours: 30, message: 'Claude took longer than forty minutes', steps: ['doop: get canvas', 'doop: get guidelines', 'doop: create frame', 'doop: append frame html', 'doop: get frame screenshot'] }
];

// Coding agents that were started, for Agent Runs: one whose pull request merged, one asking, one that did not start.
const agentRuns = [
  { task: 'lumenhealth/booking#107', ok: true, hours: 50, model: 'sonnet', link: 'https://t3.example.com/thread/demo-merged' },
  { task: 'cu-86a1b2c', ok: false, hours: 26, model: null, message: 'No repository folder for this project' },
  { task: 'NW-18', ok: true, hours: 4, model: 'opus', link: 'https://t3.example.com/thread/demo-case-study' }
];

/** Two weeks of made-up agent usage, so Usage has days, models and a spike. */
const usageRows = (today) => Array.from({ length: 14 }, (_, back) => ['claude-sonnet', 'claude-opus'].map((model, index) => {
  const amount = (((back * 7) % 11) + 2 + (back === 3 ? 20 : 0)) * (index + 1);
  return { day: addDays(today, -back), model, branch: '', input_tokens: amount * 9000, output_tokens: amount * 2500, cache_read_tokens: amount * 60000, cache_creation_tokens: amount * 4000, messages: amount * 6, sessions: 2, cost_usd: amount * 0.14 };
})).flat();

// What the AI answered to a research that nobody has read yet: it is on Needs Me under Agent responded, and Decide shows it (SDC-312).
const answered = {
  task: 'INT-1',
  asked: 'Which of the paper form\'s questions can we leave out online?',
  reply: `**Leave out four of them.** The booking form already asks for name, phone and date of birth, and the fax number is not used by anything.

| Question | Keep online? | Why |
| --- | --- | --- |
| Name, phone, date of birth | No | The booking form has them |
| Fax number | No | Nothing reads it |
| Allergies and medications | Yes | Needed before the first visit |
| Insurance member number | Yes, optional | Saves time at the desk |

- Ask allergies and medications on one screen, with a "none" box for each.
- I assumed the clinic keeps its consent wording as it is; [the form accessibility guidance](https://example.com/forms-guide) suggests a plainer version.`
};

// Made-up connected accounts and how each source last synced, so Accounts and Sources have something on them. Their tokens are not real
// (nothing is read from a source in demo mode anyway).
const accounts = [
  { provider: 'github', external_id: 'demo-github', login: 'example-dev', name: 'Demo Person' },
  { provider: 'github', external_id: 'token:demo-acme', login: 'example-dev', name: 'Acme Corp' },
  { provider: 'clickup', external_id: 'demo-clickup', login: 'demo@example.com', name: 'Demo Person' },
  { provider: 'linear', external_id: 'demo-linear', login: 'demo@example.com', name: 'Harbor & Pine' },
  { provider: 'jira', external_id: 'demo-jira', login: 'demo@example.com', name: 'example.atlassian.net', broken: 'Jira refused the API token. Give a new one.' }
];
const syncs = [
  { source: 'github', ok: true, count: 14, rate: { remaining: 4812, limit: 5000 } },
  { source: 'clickup', ok: true, count: 8 },
  { source: 'linear', ok: true, count: 6 },
  { source: 'jira', ok: false, count: 0, message: 'Jira refused the API token. Give a new one.' }
];

async function seedConnections(store) {
  for (const { broken, ...account } of accounts) {
    const saved = await store.saveAccount({ ...account, avatar_url: null, scopes: null, token_encrypted: 'demo', refresh_token_encrypted: null, token_expires_at: null });
    if (broken) await store.setAccountStatus(saved.id, 'needs_reconnect', broken);
  }
  for (const { source, ...result } of syncs) {
    await store.syncStarted(source);
    await store.syncFinished(source, result);
  }
}

/** Makes the demo clients, projects, tasks and notes when there are no clients yet. Returns what it made, or null when it did nothing. */
export async function seedDemo(store, { today = new Date().toISOString().slice(0, 10), apiUrl = (process.env.PUBLIC_API_URL || 'http://localhost:3000').replace(/\/+$/, '') } = {}) {
  if ((await store.listClients({ status: 'all' })).length) return null;
  await seedConnections(store);
  const clientIds = new Map();
  for (const client of clients) clientIds.set(client.slug, (await store.createClient({ ...client, status: 'active' })).id);
  const projectIds = new Map();
  for (const { client, ...project } of projects) {
    const created = await store.createProject({ ...project, client_id: clientIds.get(client), status: 'active' });
    projectIds.set(project.slug, { id: created.id, client_id: clientIds.get(client) });
  }
  let count = 0;
  const taskIds = new Map();
  for (const task of tasks) {
    const { id: projectId, client_id: clientId } = projectIds.get(task.project);
    const done = task.state === 'done';
    const native = task.source === 'pm';
    const parent = task.parent ? tasks.find((item) => item.id === task.parent) : null;
    const saved = await store.upsertTask({
      client_id: clientId, project_id: projectId, source: task.source, scope: native ? `pm:project:${projectId}` : task.scope, external_id: task.id, kind: task.kind || (task.source === 'github' ? 'issue' : 'task'),
      title: task.title, body: task.body ?? null, state: task.state || 'open', status: task.status || (done ? 'closed' : 'open'),
      url: native ? null : task.source === 'github' ? `https://github.com/${task.id.replace('#', task.kind === 'pr' ? '/pull/' : '/issues/')}` : `https://example.com/${task.source}/${task.id}`,
      labels: task.labels || [], assignees: task.assignees || (task.mine ? ['you'] : []), blocked_by: (task.blocked || []).map((id) => ({ id, title: tasks.find((item) => item.id === id).title })),
      ...(parent && { parent_external_id: parent.id, parent_title: parent.title }), priority: task.priority ?? null, due_date: task.due == null ? null : addDays(today, task.due),
      pr_checks: task.checks ?? null, pr_mergeable: task.mergeable ?? null, pr_head_ref: task.head ?? null,
      author: task.by || 'jamie-r', comment_count: task.comments ?? 0, last_comment_at: task.comments ? ago(task.hours ?? 6) : null,
      source_created_at: ago(24 * 9), source_updated_at: ago(task.hours ?? 6), seen_at: new Date().toISOString().slice(0, 19).replace('T', ' ')
    }, { quiet: true });
    for (const comment of task.thread || []) await store.addTaskComment(saved.id, { body: comment.body, author: comment.by, at: new Date(ago(comment.hours)) });
    if (task.thread?.length) await store.refreshCommentActivity(saved.id);
    taskIds.set(task.id, { id: saved.id, project_id: projectId });
    if (task.sleep && saved.id) await store.updateTask(saved.id, { hold: 'waiting', hold_status: task.status || 'open', hold_since: ago(1), follow_up_on: addDays(today, task.sleep), snoozed: true, snoozed_until: null });
    if (task.mine && saved.id) await store.markAssigned(saved.id, { by: task.by, at: ago(task.hours ?? 6) });
    if (task.schedule && saved.id) await saveSchedule(store, await store.getTask(saved.id), scheduleInput(task.schedule));
    if (task.agent && saved.id) await seedAgent(store, saved.id, apiUrl);
    if (task.waiting && saved.id) await store.updateTask(saved.id, { hold: 'waiting', hold_status: task.status, hold_note: task.waiting.on, hold_since: ago(task.waiting.since), follow_up_on: addDays(today, task.waiting.days), snoozed: false, snoozed_until: null });
    if (task.merged && saved.id) await store.saveThreads([{ task_id: saved.id, thread_id: 'demo-merged', link: 'https://t3.example.com/thread/demo-merged', title: task.title, status: 'settled', pending_requests: 0, pr_url: task.merged, pr_state: 'merged', merged_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }]);
    count += 1;
  }
  for (const note of notes) {
    const slug = note.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    await store.createPmNote({ path: `${note.client || 'general'}/${slug}.md`, content: note.content, hash: slug, client_id: note.client ? clientIds.get(note.client) : null });
  }
  for (const run of runs) {
    const task = taskIds.get(run.task);
    if (!task?.id) continue;
    const launch = await store.createLaunch({ taskId: task.id, projectId: task.project_id, action: run.action, title: tasks.find((item) => item.id === run.task).title, options: { prompt: 'Demo' } });
    await store.claimLaunch();
    await store.addLaunchProgress(launch.id, run.steps);
    await store.finishLaunch(launch.id, { ok: run.ok, message: run.message, ...(run.reply && { output: { status: 'completed', reply: run.reply } }) });
    if (run.reply) await store.addTaskComment(task.id, { body: researchComment(run.reply, { source: 'pm' }), author: 'Demo Person', at: new Date(Date.now() - run.hours * 3_600_000) });
    // When it ran (a database keeps times; the in-memory store has none).
    const sql = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
    await store.pool?.query('UPDATE launches SET created_at = ?, claimed_at = ?, finished_at = ? WHERE id = ?', [sql(run.hours + 0.1), sql(run.hours + 0.05), sql(run.hours - run.minutes / 60), launch.id]);
  }
  for (const run of agentRuns) {
    const task = taskIds.get(run.task);
    if (!task?.id) continue;
    const launch = await store.createLaunch({ taskId: task.id, projectId: task.project_id, action: 't3', title: tasks.find((item) => item.id === run.task).title, options: { prompt: 'Demo', ...(run.model && { model: run.model }) } });
    await store.claimLaunch();
    await store.finishLaunch(launch.id, { ok: run.ok, message: run.message ?? null, url: run.link });
    const at = new Date(Date.now() - run.hours * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
    await store.pool?.query('UPDATE launches SET created_at = ?, claimed_at = ?, finished_at = ? WHERE id = ?', [at, at, at, launch.id]);
  }
  await store.replaceUsage({ host: 'demo-mac', provider: 'claude', from: addDays(today, -13), to: today, rows: usageRows(today) });
  const asked = taskIds.get(answered.task);
  if (asked?.id) {
    const launch = await store.createLaunch({ taskId: asked.id, projectId: asked.project_id, action: 'research', title: tasks.find((item) => item.id === answered.task).title, options: { prompt: 'Demo', reply_to: 'demo', question: answered.asked } });
    await store.claimLaunch();
    await store.finishLaunch(launch.id, { ok: true, message: 'Posted the reply as a comment on the task', output: { status: 'completed', reply: answered.reply } });
    await store.updateTask(asked.id, { hold: 'in_review', hold_status: 'In progress', hold_since: new Date().toISOString() });
    await store.addTaskComment(asked.id, { body: researchComment(answered.reply, { reply: true, source: 'pm' }), author: 'Demo Person', at: new Date() });
  }
  return { clients: clients.length, projects: projects.length, tasks: count, notes: notes.length };
}
