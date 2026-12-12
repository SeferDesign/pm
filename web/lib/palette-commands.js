/** What the search palette offers besides search results: obvious actions, and the app's pages once you type a name. */

export const pages = [
  ['Today', '/'], ['In Progress', '/in-progress'], ['Changes', '/changes'], ['Plan', '/plan'], ['Upcoming', '/upcoming'], ['Agent runs', '/agents'], ['Tasks', '/tasks'], ['Projects', '/projects'],
  ['Clients', '/clients'], ['Notes', '/notes'], ['Sources', '/sources'], ['Linear', '/linear'], ['Workflows', '/workflows'], ['Onboarding', '/workflows/onboarding'], ['Meeting', '/workflows/meeting'], ['Accounts', '/accounts']
];

/** "New task" is listed as soon as the palette opens; the pages only match what you type. */
export function paletteCommands(query) {
  const text = String(query || '').trim().toLowerCase();
  const create = [{ key: 'new-task', label: 'New task', hint: 'At GitHub, ClickUp or Linear', action: 'new-task' }];
  const goTo = pages.map(([label, href]) => ({ key: `page${href}`, label, hint: '', href }));
  if (!text) return { Create: create, 'Go to': [] };
  const match = (item) => `${item.label} ${item.hint}`.toLowerCase().includes(text);
  return { Create: create.filter(match), 'Go to': goTo.filter((item) => item.label.toLowerCase().includes(text)) };
}
