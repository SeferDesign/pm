import { externalKey } from './shared.js';

const chunks = (list, size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));
const parsed = (value, fallback) => (value === null || value === undefined ? fallback : typeof value === 'string' ? JSON.parse(value) : value);
const sqlTime = (value) => (value ? new Date(value).toISOString().slice(0, 19).replace('T', ' ') : null);

export function presentConversion(row) {
  if (!row) return null;
  return {
    id: Number(row.id), project_id: Number(row.project_id), status: row.status, previous: parsed(row.previous, {}), summary: parsed(row.summary, {}),
    items: parsed(row.items, []), relinks: parsed(row.relinks, []), follow_up: parsed(row.follow_up, {}),
    created_at: row.created_at ? new Date(row.created_at).toISOString() : null, undone_at: row.undone_at ? new Date(row.undone_at).toISOString() : null
  };
}

// Moving a project's Linear tasks into pm (SDC-288, see docs/decoupling-linear.md): part of the flat MySqlStore API (see ../store.js).
export const conversionsMethods = {
  /** Which of these task ids a source already holds (the ones a conversion would collide with). */
  async heldExternalIds(source, externalIds) {
    const held = new Set();
    for (const part of chunks(externalIds)) {
      for (const row of await this.query('SELECT external_id FROM tasks WHERE source = ? AND external_id IN (?)', [source, part])) held.add(row.external_id);
    }
    return held;
  },

  /** The tasks (subtasks, pull requests) whose parent or closed task is one of these keys: `{ id, parent_key, closes_key }`, each set only when it is one of them. */
  async taskLinksTo(keys) {
    const wanted = new Set(keys);
    const found = [];
    for (const part of chunks(keys)) {
      for (const row of await this.query('SELECT id, parent_key, closes_key FROM tasks WHERE parent_key IN (?) OR closes_key IN (?)', [part, part])) {
        found.push({ id: Number(row.id), parent_key: wanted.has(row.parent_key) ? row.parent_key : null, closes_key: wanted.has(row.closes_key) ? row.closes_key : null });
      }
    }
    return found;
  },

  /**
   * Turns a project's Linear tasks into tasks of pm in one step (all of it or none): each keeps its row, so its threads, plans, notes and
   * pull requests stay with it, and its id (ENG-5) and number; only its source, scope, key and address change. The tasks that name it as their
   * parent or as what a pull request closes are pointed at the new key. The project stops following Linear, takes `taskKey`, and each key's
   * counter is raised to `counters[key]` so the next number is above what Linear used. Returns the record that `undoConversion` replays.
   */
  async convertProjectToPm(projectId, { fromScope, toScope, taskKey, counters = {}, previous, summary = {} }) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.query("SELECT id, external_id, scope, external_key, url FROM tasks WHERE scope = ? AND source = 'linear' FOR UPDATE", [fromScope]);
      const items = rows.map((row) => ({ task_id: Number(row.id), external_id: row.external_id, scope: row.scope, external_key: row.external_key, url: row.url, key: externalKey('pm', row.external_id) }));
      for (const item of items) {
        await connection.query("UPDATE tasks SET source = 'pm', scope = ?, external_key = ?, url = NULL, legacy_url = ? WHERE id = ?", [toScope, item.key, item.url, item.task_id]);
      }
      const renamed = new Map(items.map((item) => [item.external_key, item.key]));
      const relinks = [];
      for (const keys of chunks([...renamed.keys()])) {
        const [linked] = await connection.query('SELECT id, parent_key, closes_key FROM tasks WHERE parent_key IN (?) OR closes_key IN (?)', [keys, keys]);
        for (const row of linked) {
          for (const column of ['parent_key', 'closes_key']) {
            if (!renamed.has(row[column])) continue;
            relinks.push({ task_id: Number(row.id), column, old: row[column], new: renamed.get(row[column]) });
            await connection.query(`UPDATE tasks SET ${column} = ? WHERE id = ?`, [renamed.get(row[column]), row.id]);
          }
        }
      }
      for (const [key, number] of Object.entries(counters)) {
        await connection.query('INSERT INTO task_counters (task_key, last_number) VALUES (?, ?) ON DUPLICATE KEY UPDATE last_number = GREATEST(last_number, ?)', [key, number, number]);
      }
      await connection.query('UPDATE projects SET linear_targets = ?, task_key = ? WHERE id = ?', ['[]', taskKey, projectId]);
      const [made] = await connection.query('INSERT INTO task_conversions (project_id, previous, summary, items, relinks) VALUES (?, ?, ?, ?, ?)',
        [projectId, JSON.stringify(previous ?? {}), JSON.stringify(summary), JSON.stringify(items), JSON.stringify(relinks)]);
      await connection.commit();
      return this.getConversion(made.insertId);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  /** Puts everything a conversion changed back as it was (the project follows Linear again; the next sync brings Linear's changes in). */
  async undoConversion(id) {
    const conversion = await this.getConversion(id);
    if (!conversion || conversion.status !== 'converted') return null;
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const item of conversion.items) {
        await connection.query("UPDATE tasks SET source = 'linear', scope = ?, external_key = ?, url = ?, legacy_url = NULL WHERE id = ?", [item.scope, item.external_key, item.url, item.task_id]);
      }
      for (const link of conversion.relinks) await connection.query(`UPDATE tasks SET ${link.column} = ? WHERE id = ?`, [link.old, link.task_id]);
      const { linear_targets: targets = [], task_key: taskKey = null } = conversion.previous;
      await connection.query('UPDATE projects SET linear_targets = ?, task_key = ? WHERE id = ?', [JSON.stringify(targets), taskKey, conversion.project_id]);
      await connection.query("UPDATE task_conversions SET status = 'undone', undone_at = ? WHERE id = ?", [sqlTime(new Date()), id]);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return this.getConversion(id);
  },

  async getConversion(id) {
    const [row] = await this.query('SELECT * FROM task_conversions WHERE id = ?', [id]);
    return presentConversion(row);
  },

  /** The project's newest conversion (undone or not), or null. */
  async latestConversion(projectId) {
    const [row] = await this.query('SELECT * FROM task_conversions WHERE project_id = ? ORDER BY id DESC LIMIT 1', [projectId]);
    return presentConversion(row);
  },

  /** What was done for each task after a conversion, by task id (comments and pictures copied, the Linear state): replaces what was kept. */
  async saveConversionFollowUp(id, followUp) {
    await this.pool.query('UPDATE task_conversions SET follow_up = ? WHERE id = ?', [JSON.stringify(followUp), id]);
  }
};
