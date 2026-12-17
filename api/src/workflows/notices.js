// What the Workflows have to say to a client without being asked: `GET /overview` carries it with what the apps already read, so the
// launcher's empty state can say "Meeting notes with no follow-up yet" or "Acme's pause ended" without a request of its own. Each Workflow
// adds its key here; every one is small (a count and a few lines), never a list to page through.
export async function workflowNotices() {
  return {};
}
