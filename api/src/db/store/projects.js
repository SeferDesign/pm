import { presentTimeline } from '../../timeline.js';
import { isoTime, presentProject, projectRow, countColumns } from './shared.js';

// Projects: part of the flat MySqlStore API (see ../store.js).
export const projectsMethods = {
  async listProjects({ clientId, status, q } = {}) {
    const where = ["c.status <> 'done'"];
    const values = [];
    if (clientId) { where.push('p.client_id = ?'); values.push(clientId); }
    if (status && status !== 'all') { where.push('p.status = ?'); values.push(status); }
    if (q) {
      where.push('(p.name LIKE ? OR p.slug LIKE ? OR c.name LIKE ? OR p.description LIKE ?)');
      const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
      values.push(like, like, like, like);
    }
    const rows = await this.query(`SELECT p.*, c.auto_pr AS client_auto_pr, c.slug AS client_slug, c.name AS client_name, c.abbreviation AS client_abbreviation, c.color AS client_color,
        ${countColumns},
        MAX(COALESCE(t.source_updated_at, t.updated_at)) AS last_activity_at
      FROM projects p JOIN clients c ON c.id = p.client_id LEFT JOIN tasks t ON t.project_id = p.id
      WHERE ${where.join(' AND ')}
      GROUP BY p.id ORDER BY FIELD(p.status, 'active', 'paused', 'done'), c.name, p.name`, values);
    return this.withTimelines(rows.map((row) => ({ ...presentProject(row), last_activity_at: isoTime(row.last_activity_at) })));
  },

  /**
   * Adds each project's timeline: its target date (pm's, else a source's), milestones and progress (timeline.js). Progress is the tasks done
   * and open now, plus the finished ones already purged, which only `task_events` remembers (their rows point at no task any more).
   */
  async withTimelines(projects) {
    const ids = projects.filter(Boolean).map((project) => project.id);
    if (!ids.length) return projects;
    const [marks, counts, gone] = await Promise.all([
      this.query('SELECT id, project_id, source, kind, name, due_date, url FROM project_milestones WHERE project_id IN (?)', [ids]),
      this.query("SELECT project_id, COALESCE(SUM(state IN ('open', 'active')), 0) AS open_count, COALESCE(SUM(state = 'done'), 0) AS done_count FROM tasks WHERE project_id IN (?) AND kind <> 'pr' GROUP BY project_id", [ids]),
      this.query("SELECT project_id, COUNT(*) AS purged FROM task_events WHERE project_id IN (?) AND kind IN ('finished', 'cleared') AND task_id IS NULL GROUP BY project_id", [ids])
    ]);
    const by = (rows, id) => rows.filter((row) => Number(row.project_id) === id);
    return projects.map((project) => {
      if (!project) return project;
      const [count] = by(counts, project.id);
      const [purged] = by(gone, project.id);
      return {
        ...project,
        ...presentTimeline(project, {
          marks: by(marks, project.id).map((mark) => ({ ...mark, due_date: String(mark.due_date).slice(0, 10) })),
          progress: { done: Number(count?.done_count || 0) + Number(purged?.purged || 0), open: Number(count?.open_count || 0) }
        })
      };
    });
  },

  /** A project by id, by "client/project" slugs, or by its slug alone when only one client has it. */
  async getProject(ref) {
    const text = String(ref);
    let rows;
    if (/^\d+$/.test(text)) {
      rows = await this.query('SELECT p.*, c.auto_pr AS client_auto_pr, c.slug AS client_slug, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ?', [Number(text)]);
    } else if (text.includes('/')) {
      const [client, project] = text.split('/', 2);
      rows = await this.query('SELECT p.*, c.auto_pr AS client_auto_pr, c.slug AS client_slug, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE c.slug = ? AND p.slug = ?', [client, project]);
    } else {
      rows = await this.query('SELECT p.*, c.auto_pr AS client_auto_pr, c.slug AS client_slug, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.slug = ?', [text]);
      if (rows.length > 1) {
        const error = new Error(`More than one client has a project called ${text}; use client/${text}`);
        error.status = 409;
        throw error;
      }
    }
    return (await this.withTimelines([presentProject(rows[0])]))[0];
  },

  async findProject(clientId, slug) {
    const [row] = await this.query('SELECT * FROM projects WHERE client_id = ? AND slug = ?', [clientId, slug]);
    return presentProject(row);
  },

  async createProject(input) {
    const [result] = await this.pool.query('INSERT INTO projects SET ?', [projectRow(input)]);
    return this.getProject(result.insertId);
  },

  async updateProject(id, input) {
    const fields = projectRow(input);
    if (Object.keys(fields).length) await this.pool.query('UPDATE projects SET ? WHERE id = ?', [fields, id]);
    return this.getProject(id);
  },

  async deleteProject(id) {
    const [result] = await this.pool.query('DELETE FROM projects WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  /** pm's own milestone on a project: a name and a day. */
  async addProjectMilestone(projectId, { name, due_date }) {
    const [result] = await this.pool.query("INSERT INTO project_milestones (project_id, source, kind, name, due_date) VALUES (?, 'pm', 'milestone', ?, ?)", [projectId, name, due_date]);
    return this.getProjectMilestone(projectId, result.insertId);
  },

  async getProjectMilestone(projectId, id) {
    const [row] = await this.query("SELECT id, name, due_date FROM project_milestones WHERE id = ? AND project_id = ? AND source = 'pm'", [id, projectId]);
    return row ? { id: Number(row.id), name: row.name, date: String(row.due_date).slice(0, 10), source: 'pm', url: null } : null;
  },

  async updateProjectMilestone(projectId, id, input) {
    if (Object.keys(input).length) await this.pool.query("UPDATE project_milestones SET ? WHERE id = ? AND project_id = ? AND source = 'pm'", [input, id, projectId]);
    return this.getProjectMilestone(projectId, id);
  },

  async deleteProjectMilestone(projectId, id) {
    const [result] = await this.pool.query("DELETE FROM project_milestones WHERE id = ? AND project_id = ? AND source = 'pm'", [id, projectId]);
    return result.affectedRows > 0;
  },

  /**
   * What a source reported for one scope of a project (a GitHub milestone, a Linear project's target date or a cycle's end): `marks` are
   * `{ kind, name, due_date, url }`, and replace what that scope said before. Nothing is written when it says the same.
   */
  async replaceSourceMarks(projectId, source, scope, marks) {
    const wanted = marks.map((mark) => [projectId, source, scope, mark.kind, String(mark.name).slice(0, 255), mark.due_date, mark.url ? String(mark.url).slice(0, 1024) : null]);
    const held = await this.query('SELECT kind, name, due_date, url FROM project_milestones WHERE project_id = ? AND source = ? AND scope = ?', [projectId, source, scope]);
    const key = (kind, name, date, url) => JSON.stringify([kind, name, String(date).slice(0, 10), url ?? null]);
    const same = new Set(held.map((mark) => key(mark.kind, mark.name, mark.due_date, mark.url)));
    if (held.length === wanted.length && wanted.every((row) => same.has(key(row[3], row[4], row[5], row[6])))) return false;
    await this.pool.query('DELETE FROM project_milestones WHERE project_id = ? AND source = ? AND scope = ?', [projectId, source, scope]);
    if (wanted.length) await this.pool.query('INSERT INTO project_milestones (project_id, source, scope, kind, name, due_date, url) VALUES ?', [wanted]);
    return true;
  },

  /** Projects with a GitHub repository, ClickUp lists or Linear teams to read; with `done`, the finished ones (not read) instead. */
  async projectsWithRemoteSources({ done = false } = {}) {
    return (await this.query(`SELECT p.* FROM projects p JOIN clients c ON c.id = p.client_id
      WHERE (c.status = 'done' OR p.status = 'done') = ${done ? 'TRUE' : 'FALSE'} AND (JSON_LENGTH(p.github_repos) > 0 OR JSON_LENGTH(p.clickup_targets) > 0 OR JSON_LENGTH(p.linear_targets) > 0 OR JSON_LENGTH(p.jira_targets) > 0 OR JSON_LENGTH(p.bitbucket_repos) > 0)`)).map(presentProject);
  },
};
