import { presentPmNote } from './shared.js';
import { launchWaiter } from '../../launch-wait.js';

// Pm notes: part of the flat MySqlStore API (see ../store.js).
export const pmNotesMethods = {
  /** Newest first. `clientId`, `projectId`, `taskId` narrow it to what a note is tied to (a task's note is its project's too). */
  async listPmNotes({ includeDeleted = false, clientId, projectId, taskId } = {}) {
    const where = includeDeleted ? [] : ['deleted = FALSE'];
    const values = [];
    for (const [column, value] of [['client_id', clientId], ['project_id', projectId], ['task_id', taskId]]) {
      if (value !== undefined && value !== null) { where.push(`${column} = ?`); values.push(Number(value)); }
    }
    const rows = await this.query(`SELECT * FROM pm_notes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, id DESC`, values);
    return rows.map(presentPmNote);
  },

  /** Every live note's id, version and path, without its text: enough to tell which ones a Mac copy is behind on. */
  async pmNoteVersions() {
    return (await this.query('SELECT id, version, path FROM pm_notes WHERE deleted = FALSE')).map((row) => ({ id: Number(row.id), version: Number(row.version), path: row.path }));
  },

  /**
   * What `pm agent` compares to know whether pm's notes changed since its last sync: it differs after any note is made, saved, moved or
   * deleted (each saves a new version, and a deleted note stays as a mark), so the agent need not read the list to find out.
   */
  async pmNotesVersion() {
    const [row] = await this.query('SELECT COUNT(*) AS notes, COALESCE(SUM(version), 0) AS versions FROM pm_notes');
    return `${Number(row.notes)}.${Number(row.versions)}`;
  },

  /** Rejects when the database does not answer. */
  async ping() {
    await this.pool.query('SELECT 1');
  },

  async getPmNote(id) {
    const [row] = await this.query('SELECT * FROM pm_notes WHERE id = ?', [Number(id) || 0]);
    return presentPmNote(row);
  },

  async getPmNoteByPath(notePath) {
    const [row] = await this.query('SELECT * FROM pm_notes WHERE path = ?', [notePath]);
    return presentPmNote(row);
  },

  /** A new note, or a deleted one at the same path brought back with this content. Null when a live note has the path. */
  async createPmNote({ path: notePath, content, hash, client_id = null, project_id = null, task_id = null }) {
    const existing = await this.getPmNoteByPath(notePath);
    if (existing && !existing.deleted) return null;
    if (existing) {
      const [result] = await this.pool.query(`UPDATE pm_notes SET content = ?, hash = ?, client_id = ?, project_id = ?, task_id = ?, deleted = FALSE,
        version = version + 1, updated_at = UTC_TIMESTAMP() WHERE id = ? AND deleted = TRUE`, [content, hash, client_id, project_id, task_id, existing.id]);
      if (result.affectedRows) launchWaiter.wake();
      return result.affectedRows ? this.getPmNote(existing.id) : null;
    }
    try {
      const [result] = await this.pool.query(`INSERT INTO pm_notes (path, content, hash, client_id, project_id, task_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [notePath, content, hash, client_id, project_id, task_id]);
      // A claim the agent is holding answers now, so its Mac copy follows at once.
      launchWaiter.wake();
      return this.getPmNote(result.insertId);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return null;
      throw error;
    }
  },

  /** Saves a note when it is still at `baseVersion` (or always, without one). Null when it moved on or is gone. */
  async updatePmNote(id, { path: notePath, content, hash, client_id, project_id, task_id }, baseVersion = null) {
    const sets = ['version = version + 1', 'updated_at = UTC_TIMESTAMP()'];
    const values = [];
    if (notePath !== undefined) { sets.push('path = ?'); values.push(notePath); }
    for (const [column, value] of [['client_id', client_id], ['project_id', project_id], ['task_id', task_id]]) {
      if (value !== undefined) { sets.push(`${column} = ?`); values.push(value); }
    }
    if (content !== undefined) { sets.push('content = ?', 'hash = ?'); values.push(content, hash); }
    const [result] = await this.pool.query(`UPDATE pm_notes SET ${sets.join(', ')} WHERE id = ? AND deleted = FALSE${baseVersion == null ? '' : ' AND version = ?'}`,
      [...values, Number(id) || 0, ...(baseVersion == null ? [] : [Number(baseVersion)])]);
    if (result.affectedRows) launchWaiter.wake();
    return result.affectedRows ? this.getPmNote(id) : null;
  },

  async deletePmNote(id, baseVersion = null) {
    const [result] = await this.pool.query(`UPDATE pm_notes SET deleted = TRUE, version = version + 1, updated_at = UTC_TIMESTAMP()
      WHERE id = ? AND deleted = FALSE${baseVersion == null ? '' : ' AND version = ?'}`, [Number(id) || 0, ...(baseVersion == null ? [] : [Number(baseVersion)])]);
    if (result.affectedRows) launchWaiter.wake();
    return result.affectedRows > 0;
  },
};
