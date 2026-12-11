// The index behind /v1/search: what search matches (task titles, ids and sections, project and client names, notes file
// names) kept in memory, with each entry's text folded to lower case and without accents. It is made again when something
// search reads may have changed (a sync, or a write to a task, project, client, note or source: pulse.searchVersion()), the
// first time someone searches after that, so a keystroke costs a scan of memory instead of a database query and a walk of
// the notes folder. Tasks are kept as ids in the order they are listed; the few shown are read fresh from the database, so
// what they show (state, pull request, agent) is never older than the match.
import path from 'node:path';

/** Lower case, accents removed: what both the entries and the words searched for are matched as. */
export function fold(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function createSearchIndex({ store, pulse, notesRoot, listFiles, limits = { tasks: 12, projects: 8, clients: 8, notes: 8 } }) {
  let built = null;

  async function build() {
    const root = notesRoot();
    const [tasks, projects, clients, files] = await Promise.all([
      store.searchableTasks(),
      store.listProjects({ status: 'all' }),
      store.listClients(),
      root ? listFiles(root, path.resolve(root)).catch(() => []) : []
    ]);
    return {
      tasks: tasks.map((task) => ({ id: task.id, text: fold([task.title, task.external_id, task.section].join('\n')) })),
      projects: projects.map((project) => ({ project, text: fold([project.name, project.slug, project.client_name].join('\n')) })),
      clients: clients.map((client) => ({ client, text: fold([client.name, client.slug].join('\n')) })),
      notes: files.map((file) => ({ file, text: fold(file) }))
    };
  }

  /** The index for what is stored now, made once however many searches ask while it is made. */
  function current() {
    const version = pulse.searchVersion();
    if (built?.version !== version) {
      const entry = { version, index: build() };
      // A failed build is not kept: the next search tries again.
      entry.index.catch(() => { if (built === entry) built = null; });
      built = entry;
    }
    return built.index;
  }

  return {
    async search(query) {
      const q = fold(query);
      const index = await current();
      const found = (entries) => entries.filter((entry) => entry.text.includes(q));
      const ids = found(index.tasks).slice(0, limits.tasks).map((entry) => entry.id);
      return {
        tasks: await store.tasksByIds(ids),
        projects: found(index.projects).slice(0, limits.projects).map((entry) => entry.project),
        clients: found(index.clients).slice(0, limits.clients).map((entry) => entry.client),
        notes: found(index.notes).slice(0, limits.notes).map(({ file }) => ({ file, title: path.basename(file, path.extname(file)) }))
      };
    }
  };
}
