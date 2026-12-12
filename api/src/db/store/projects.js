import { isoTime, clientColorSql, presentProject, projectRow, countColumns } from './shared.js';

// Projects: part of the flat MySqlStore API (see ../store.js).
export const projectsMethods = {
  async listProjects({ clientId, status, q } = {}) {
    const where = ['c.archived = FALSE'];
    const values = [];
    if (clientId) { where.push('p.client_id = ?'); values.push(clientId); }
    if (status && status !== 'all') { where.push('p.status = ?'); values.push(status); }
    if (q) {
      where.push('(p.name LIKE ? OR p.slug LIKE ? OR c.name LIKE ? OR p.description LIKE ?)');
      const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
      values.push(like, like, like, like);
    }
    const rows = await this.query(`SELECT p.*, c.auto_pr AS client_auto_pr, c.notes_folder AS client_notes_folder, c.slug AS client_slug, c.name AS client_name, ${clientColorSql('c')} AS client_color,
        ${countColumns},
        MAX(COALESCE(t.source_updated_at, t.updated_at)) AS last_activity_at
      FROM projects p JOIN clients c ON c.id = p.client_id LEFT JOIN tasks t ON t.project_id = p.id
      WHERE ${where.join(' AND ')}
      GROUP BY p.id ORDER BY FIELD(p.status, 'active', 'paused', 'done'), c.name, p.name`, values);
    return rows.map((row) => ({ ...presentProject(row), last_activity_at: isoTime(row.last_activity_at) }));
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
    return presentProject(rows[0]);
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

  /** Projects with a GitHub repository, ClickUp lists or Linear teams to read. */
  async projectsWithRemoteSources() {
    return (await this.query(`SELECT p.* FROM projects p JOIN clients c ON c.id = p.client_id
      WHERE c.archived = FALSE AND p.status <> 'done' AND (JSON_LENGTH(p.github_repos) > 0 OR JSON_LENGTH(p.clickup_targets) > 0 OR JSON_LENGTH(p.linear_targets) > 0 OR JSON_LENGTH(p.jira_targets) > 0)`)).map(presentProject);
  },
};
