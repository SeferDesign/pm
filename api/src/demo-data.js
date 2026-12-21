// Made-up clients, projects, tasks and notes for the local stack (DEMO_DATA, on by default there), so it is never a copy of anyone's real
// work and no account has to be connected: every screen has something on it, and a screenshot taken from it shows nothing private.
// It runs on the first start of an empty demo database and again after `npm run local -- demo reset`, with days counted from today, so
// "overdue", "due today" and "next week" are always true. Nothing here is read from, or sent to, GitHub, ClickUp or Linear.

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
  { project: 'brand-site', source: 'clickup', scope: 'harbor-pine/brand', id: 'cu-86a1b3d', title: 'Replace the hero photo on the home page', due: 6, priority: 'normal', status: 'to do', hours: 12 },
  { project: 'brand-site', source: 'clickup', scope: 'harbor-pine/brand', id: 'cu-86a1b4e', title: 'Audit page speed and compress images', due: -5, priority: 'normal', status: 'to do', hours: 50 },
  { project: 'brand-site', source: 'clickup', scope: 'harbor-pine/brand', id: 'cu-86a1b5f', title: 'Set up the 2027 content calendar', due: 20, priority: 'low', status: 'future', hours: 70 },
  { project: 'portfolio', source: 'linear', scope: 'northwind', id: 'NW-18', title: 'Case study layout for the three featured projects', due: 2, priority: 'high', status: 'In Progress', state: 'active', hours: 6, mine: true, by: 'Priya Nair' },
  { project: 'portfolio', source: 'linear', scope: 'northwind', id: 'NW-21', title: 'Dark mode for the gallery', due: 9, priority: 'normal', status: 'Backlog', hours: 18 },
  { project: 'portfolio', source: 'linear', scope: 'northwind', id: 'NW-23', title: 'Contact form spam protection', due: 4, priority: 'normal', status: 'Todo', hours: 9 },
  { project: 'portfolio', source: 'github', scope: 'northwind/portfolio', id: 'northwind/portfolio#9', title: 'Lazy-load the gallery images', kind: 'pr', due: null, checks: 'pending', mergeable: 'mergeable', head: 'lazy-gallery', hours: 1 },
  { project: 'newsletter', source: 'linear', scope: 'northwind', id: 'NW-30', title: 'Plain-text version of the monthly template', due: -1, priority: 'low', status: 'Todo', hours: 26 },
  { project: 'newsletter', source: 'linear', scope: 'northwind', id: 'NW-31', title: 'Unsubscribe page redesign', due: 15, priority: 'low', status: 'Backlog', hours: 40 },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#112', title: 'Reminders go out an hour late in daylight saving time', due: 0, priority: 'urgent', labels: ['bug', 'notifications'], hours: 8, comments: 5,
    body: 'The SMS reminder is scheduled in UTC and shifted by a fixed offset.\n\nSteps:\n1. Book an appointment for 9:00 on the Monday after the clocks change\n2. The reminder arrives at 9:00 instead of 8:00\n\nUse the clinic\'s time zone when scheduling.' },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#118', title: 'Let patients move an appointment without calling', due: 7, labels: ['enhancement'], state: 'active', hours: 3, sleep: 1 },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#121', title: 'Add rescheduling to the booking flow', kind: 'pr', due: null, checks: 'passing', mergeable: 'mergeable', head: 'reschedule-flow', hours: 2 },
  { project: 'patient-portal', source: 'clickup', scope: 'lumen/portal', id: 'cu-86c7d8e', title: 'Invoices page: download as PDF', due: 5, priority: 'normal', status: 'to do', hours: 15 },
  { project: 'patient-portal', source: 'clickup', scope: 'lumen/portal', id: 'cu-86c7d9f', title: 'Secure messaging: attachments', due: 11, priority: 'high', status: 'to discuss', hours: 22 },
  { project: 'patient-portal', source: 'clickup', scope: 'lumen/portal', id: 'cu-86c7e0a', title: 'Accessibility review of the sign-in flow', due: -3, priority: 'high', status: 'in progress', state: 'active', hours: 10, mine: true, by: 'Dana Whitfield' },
  // Made in pm: `assignees` (names), `parent` (an identifier), `blocked` (identifiers) and `thread` (comments, oldest first).
  { project: 'intake-forms', source: 'pm', id: 'INT-1', title: 'Map the questions on the current paper form', due: -1, priority: 'high', status: 'In progress', state: 'active', labels: ['research'], assignees: ['Demo Person'], hours: 3, mine: false,
    body: 'Photograph the paper form and list every question.\n\n- Which are required by law?\n- Which can be skipped for returning patients?',
    thread: [{ by: 'Demo Person', hours: 30, body: 'Clinic sent the scans, starting on this today.' }, { by: 'Priya Nair', hours: 5, body: 'Two of the questions are duplicates of the booking form. @Demo can we drop them?' }] },
  { project: 'intake-forms', source: 'pm', id: 'INT-2', title: 'Design the form as one question per screen', due: 6, priority: 'normal', status: 'Open', labels: ['design'], hours: 20, blocked: ['INT-1'] },
  { project: 'intake-forms', source: 'pm', id: 'INT-3', title: 'Prototype the consent step', due: 9, status: 'Open', labels: ['design', 'legal'], parent: 'INT-2', assignees: ['Demo Person'], hours: 20 },
  { project: 'intake-forms', source: 'pm', id: 'INT-4', title: 'Autosave answers so a patient can come back later', due: null, status: 'Open', labels: ['enhancement'], hours: 44 },
  { project: 'shop', source: 'github', scope: 'harborpine/shop', id: 'harborpine/shop#38', title: 'Product reviews on the catalog', state: 'done', due: -9, labels: ['enhancement'], hours: 80 },
  { project: 'booking-app', source: 'github', scope: 'lumenhealth/booking', id: 'lumenhealth/booking#101', title: 'Waiting list for full days', state: 'done', due: -12, hours: 70 }
];

const notes = [
  { client: 'harbor-pine', title: 'Kickoff: online shop', content: '# Kickoff: online shop\n\nAttendees: Jamie, Robin\n\n## Decisions\n- Launch before the spring sale\n- Apple Pay after launch, not before\n\n## Follow-ups\n- [ ] Send the checkout flow for sign-off\n- [ ] Confirm the shipping zones\n' },
  { client: 'lumen-health', title: 'Weekly check-in', content: '# Weekly check-in\n\n- Reminders bug is the priority this week\n- Rescheduling goes to review on Thursday\n- Ask about the SMS provider\'s rate limits\n' },
  { client: null, title: 'Ideas', content: '# Ideas\n\n- A shared component library for the three web projects\n- Quarterly retainer summaries\n' }
];

/** Makes the demo clients, projects, tasks and notes when there are no clients yet. Returns what it made, or null when it did nothing. */
export async function seedDemo(store, { today = new Date().toISOString().slice(0, 10) } = {}) {
  if ((await store.listClients({ status: 'all' })).length) return null;
  const clientIds = new Map();
  for (const client of clients) clientIds.set(client.slug, (await store.createClient({ ...client, status: 'active' })).id);
  const projectIds = new Map();
  for (const { client, ...project } of projects) {
    const created = await store.createProject({ ...project, client_id: clientIds.get(client), status: 'active' });
    projectIds.set(project.slug, { id: created.id, client_id: clientIds.get(client) });
  }
  let count = 0;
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
    if (task.sleep && saved.id) await store.updateTask(saved.id, { hold: 'waiting', hold_status: task.status || 'open', hold_since: ago(1), follow_up_on: addDays(today, task.sleep), snoozed: true, snoozed_until: null });
    if (task.mine && saved.id) await store.markAssigned(saved.id, { by: task.by, at: ago(task.hours ?? 6) });
    count += 1;
  }
  for (const note of notes) {
    const slug = note.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    await store.createPmNote({ path: `${note.client || 'general'}/${slug}.md`, content: note.content, hash: slug, client_id: note.client ? clientIds.get(note.client) : null });
  }
  return { clients: clients.length, projects: projects.length, tasks: count, notes: notes.length };
}
