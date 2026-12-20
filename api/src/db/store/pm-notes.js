import { checkCountsSql } from '../../pm-notes.js';
import { presentPmNote } from './shared.js';
import { launchWaiter } from '../../launch-wait.js';

// Pm notes: part of the flat MySqlStore API (see ../store.js).
export const pmNotesMethods = {
  /**
   * Newest first. `clientId`, `projectId`, `taskId` narrow it to what a note is tied to (a task's note is its project's too). `q` keeps
   * the notes whose text, file name, client or project has the words (case does not matter). Without `full`, `content` is only the
   * start of the text (enough for a title and a snippet): a list of every note should not carry every note's whole text. `onlyDeleted`
   * lists the ones deleted since `deletedSince`. `limit` and `offset` page it.
   */
  async listPmNotes({ includeDeleted = false, onlyDeleted = false, deletedSince = null, clientId, projectId, taskId, q = null, full = false, limit = null, offset = 0 } = {}) {
    const where = onlyDeleted ? ['deleted = TRUE'] : includeDeleted ? [] : ['deleted = FALSE'];
    const values = [];
    for (const [column, value] of [['client_id', clientId], ['project_id', projectId], ['task_id', taskId]]) {
      if (value !== undefined && value !== null) { where.push(`${column} = ?`); values.push(Number(value)); }
    }
    if (q) {
      const like = `%${String(q).replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
      const matches = (column) => `${column} LIKE ? ESCAPE '\\\\'`;
      where.push(`(${matches('content')} OR ${matches('path')} OR client_id IN (SELECT id FROM clients WHERE ${matches('name')}) OR project_id IN (SELECT id FROM projects WHERE ${matches('name')}))`);
      values.push(like, like, like, like);
    }
    if (onlyDeleted && deletedSince) { where.push('updated_at >= ?'); values.push(deletedSince); }
    const paging = limit ? ' LIMIT ? OFFSET ?' : '';
    if (limit) values.push(Number(limit), Number(offset) || 0);
    const rows = await this.query(`SELECT id, client_id, project_id, task_id, path, ${full ? 'content' : `LEFT(content, 2000) AS content, ${checkCountsSql()}`}, hash, version, deleted, created_at, updated_at
      FROM pm_notes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, id DESC${paging}`, values);
    return rows.map(presentPmNote);
  },

  /** Every live note's id, version and path, without its text: enough to tell which ones a Mac copy is behind on. */
  /** Every live note's id, version and path; `includeDeleted` adds the deleted ones, which keep their path (it is unique). */
  async pmNoteVersions({ includeDeleted = false } = {}) {
    return (await this.query(`SELECT id, version, path FROM pm_notes${includeDeleted ? '' : ' WHERE deleted = FALSE'}`)).map((row) => ({ id: Number(row.id), version: Number(row.version), path: row.path }));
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

  /** Brings a deleted note back at its own path (nothing else can have taken it: a deleted note keeps its path). Null when it is not deleted. */
  async restorePmNote(id) {
    const [result] = await this.pool.query(`UPDATE pm_notes SET deleted = FALSE, version = version + 1, updated_at = UTC_TIMESTAMP() WHERE id = ? AND deleted = TRUE`, [Number(id) || 0]);
    if (result.affectedRows) launchWaiter.wake();
    return result.affectedRows ? this.getPmNote(id) : null;
  },

  async deletePmNote(id, baseVersion = null) {
    const [result] = await this.pool.query(`UPDATE pm_notes SET deleted = TRUE, version = version + 1, updated_at = UTC_TIMESTAMP()
      WHERE id = ? AND deleted = FALSE${baseVersion == null ? '' : ' AND version = ?'}`, [Number(id) || 0, ...(baseVersion == null ? [] : [Number(baseVersion)])]);
    if (result.affectedRows) launchWaiter.wake();
    return result.affectedRows > 0;
  },

  // ---- Meeting follow-through (the Workflows): which meeting notes still wait for their action items to be gone through.

  /** The follow-up row of live notes, newest first. `status` narrows it to `pending`, `done` or `skipped`. */
  async listMeetingFollowUps({ status } = {}) {
    const rows = await this.query(`SELECT f.* FROM meeting_followups f JOIN pm_notes n ON n.id = f.note_id AND n.deleted = FALSE
      ${status ? 'WHERE f.status = ?' : ''} ORDER BY f.created_at DESC, f.note_id DESC`, status ? [status] : []);
    return rows.map(presentFollowUp);
  },

  async getMeetingFollowUp(noteId) {
    const [row] = await this.query('SELECT * FROM meeting_followups WHERE note_id = ?', [Number(noteId) || 0]);
    return row ? presentFollowUp(row) : null;
  },

  /**
   * Makes the note one that waits for a follow-up (`pending`) when it has no row; a row that is there is kept as it is, so a meeting
   * already followed up on is not asked about again. `finish` sets how it ended.
   */
  async ensureMeetingFollowUp(noteId) {
    await this.pool.query('INSERT IGNORE INTO meeting_followups (note_id) VALUES (?)', [Number(noteId)]);
    return this.getMeetingFollowUp(noteId);
  },

  async finishMeetingFollowUp(noteId, { status, tasks_created = 0, recap = false }) {
    await this.ensureMeetingFollowUp(noteId);
    await this.pool.query(`UPDATE meeting_followups SET status = ?, tasks_created = tasks_created + ?, recap_at = IF(?, UTC_TIMESTAMP(), recap_at),
      done_at = IF(? = 'pending', NULL, UTC_TIMESTAMP()) WHERE note_id = ?`, [status, Number(tasks_created) || 0, recap ? 1 : 0, status, Number(noteId)]);
    return this.getMeetingFollowUp(noteId);
  },
};

// ---- Hand off / pause a client (the Workflows): the record of each pause, so resuming knows what it changed.

const presentPause = (row) => ({
  id: Number(row.id),
  client_id: Number(row.client_id),
  kind: row.kind,
  starts_on: row.starts_on instanceof Date ? row.starts_on.toISOString().slice(0, 10) : String(row.starts_on).slice(0, 10),
  ends_on: row.ends_on ? (row.ends_on instanceof Date ? row.ends_on.toISOString().slice(0, 10) : String(row.ends_on).slice(0, 10)) : null,
  handed_to: row.handed_to ?? null,
  note_id: row.note_id == null ? null : Number(row.note_id),
  status: row.status,
  decisions: typeof row.decisions === 'string' ? JSON.parse(row.decisions) : row.decisions ?? [],
  created_at: row.created_at,
  resumed_at: row.resumed_at ?? null
});

Object.assign(pmNotesMethods, {
  async createClientPause({ client_id, kind, starts_on, ends_on = null, handed_to = null, note_id = null, decisions = [] }) {
    const [result] = await this.pool.query(`INSERT INTO client_pauses (client_id, kind, starts_on, ends_on, handed_to, note_id, decisions, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`, [client_id, kind, starts_on, ends_on, handed_to, note_id, JSON.stringify(decisions)]);
    return this.getClientPause(result.insertId);
  },

  async getClientPause(id) {
    const [row] = await this.query('SELECT * FROM client_pauses WHERE id = ?', [Number(id) || 0]);
    return row ? presentPause(row) : null;
  },

  /** Newest first. `status` is `open` or `resumed`; `clientId` narrows it to one client. */
  async listClientPauses({ clientId, status } = {}) {
    const where = [];
    const values = [];
    if (clientId !== undefined && clientId !== null) { where.push('client_id = ?'); values.push(Number(clientId)); }
    if (status) { where.push('status = ?'); values.push(status); }
    return (await this.query(`SELECT * FROM client_pauses ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC`, values)).map(presentPause);
  },

  async resumeClientPause(id) {
    await this.pool.query("UPDATE client_pauses SET status = 'resumed', resumed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'open'", [Number(id) || 0]);
    return this.getClientPause(id);
  }
});

const presentFollowUp = (row) => ({
  note_id: Number(row.note_id),
  status: row.status,
  tasks_created: Number(row.tasks_created),
  recap_at: row.recap_at ?? null,
  created_at: row.created_at,
  done_at: row.done_at ?? null
});
