import { isoTime, json, sqlTime } from './shared.js';

const present = (row) => row && {
  id: Number(row.id), task_id: Number(row.task_id), user_id: row.user_id ?? null, action: row.action, note: row.note ?? null, repo: row.repo ?? null,
  zone: row.zone, held: Boolean(row.held), status: row.status, run_at: isoTime(row.run_at), launch_id: row.launch_id === null ? null : Number(row.launch_id),
  asked: Boolean(row.asked), report: row.report ? json(row.report) : null, error: row.error ?? null,
  created_at: isoTime(row.created_at), started_at: isoTime(row.started_at), finished_at: isoTime(row.finished_at)
};

const times = ['run_at', 'started_at', 'finished_at'];

function columns(input) {
  const out = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (times.includes(name)) out[name] = value ? sqlTime(new Date(value)) : null;
    else if (name === 'report') out[name] = value ? JSON.stringify(value) : null;
    else out[name] = value;
  }
  return out;
}

// The Tonight queue (overnight.js): part of the flat MySqlStore API (see ../store.js).
export const overnightMethods = {
  async createOvernight(input) {
    const [result] = await this.pool.query('INSERT INTO overnight_runs SET ?', [columns(input)]);
    return this.getOvernight(result.insertId);
  },

  async getOvernight(id) {
    const [row] = await this.query('SELECT * FROM overnight_runs WHERE id = ?', [Number(id) || 0]);
    return present(row) ?? null;
  },

  async overnightOfLaunch(launchId) {
    const [row] = await this.query('SELECT * FROM overnight_runs WHERE launch_id = ?', [Number(launchId) || 0]);
    return present(row) ?? null;
  },

  async listOvernight({ taskId, statuses } = {}) {
    const where = [];
    const values = [];
    if (taskId) { where.push('task_id = ?'); values.push(Number(taskId)); }
    if (statuses) { where.push('status IN (?)'); values.push(statuses); }
    return (await this.query(`SELECT * FROM overnight_runs${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY run_at, id`, values)).map(present);
  },

  async updateOvernight(id, input) {
    const fields = columns(input);
    if (Object.keys(fields).length) await this.pool.query('UPDATE overnight_runs SET ? WHERE id = ?', [fields, id]);
  },

  /** True for the one caller that may start a queued run. */
  async claimOvernight(id, at) {
    const [result] = await this.pool.query("UPDATE overnight_runs SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'", [sqlTime(new Date(at)), id]);
    return result.affectedRows > 0;
  }
};
