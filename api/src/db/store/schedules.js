import { isoTime, json, sqlTime } from './shared.js';

const present = (row) => row && {
  task_id: Number(row.task_id), repeat: row.repeat_rule ? json(row.repeat_rule) : null, show_days: row.show_days ?? null, agent: row.agent ? json(row.agent) : null,
  zone: row.zone, user_id: row.user_id ?? null, ran_at: isoTime(row.ran_at), launch_id: row.launch_id === null ? null : Number(row.launch_id), run_error: row.run_error ?? null
};

/** The columns for the fields given; one that is not given is left as it is. */
function columns(input) {
  const out = {};
  if (input.repeat !== undefined) out.repeat_rule = input.repeat ? JSON.stringify(input.repeat) : null;
  if (input.agent !== undefined) out.agent = input.agent ? JSON.stringify(input.agent) : null;
  if (input.ran_at !== undefined) out.ran_at = input.ran_at ? sqlTime(new Date(input.ran_at)) : null;
  for (const name of ['show_days', 'zone', 'user_id', 'launch_id', 'run_error']) if (input[name] !== undefined) out[name] = input[name];
  return out;
}

// Schedules of recurring tasks and timed agents (schedules.js): part of the flat MySqlStore API (see ../store.js).
export const schedulesMethods = {
  async getSchedule(taskId) {
    const [row] = await this.query('SELECT * FROM task_schedules WHERE task_id = ?', [Number(taskId) || 0]);
    return present(row) ?? null;
  },

  async listSchedules() {
    return (await this.query('SELECT * FROM task_schedules ORDER BY task_id')).map(present);
  },

  async saveSchedule(taskId, input) {
    const fields = columns(input);
    if (!Object.keys(fields).length) return;
    const [result] = await this.pool.query('UPDATE task_schedules SET ? WHERE task_id = ?', [fields, taskId]);
    if (!result.affectedRows) await this.pool.query('INSERT INTO task_schedules SET ?', [{ ...fields, task_id: taskId }]);
  },

  /** Hands the schedule on to the next task of its series, and lets go of the claim. */
  async moveSchedule(fromTaskId, toTaskId, input) {
    await this.pool.query('UPDATE task_schedules SET ? WHERE task_id = ?', [{ ...columns(input), task_id: toTaskId, claimed_at: null }, fromTaskId]);
  },

  async deleteSchedule(taskId) {
    await this.pool.query('DELETE FROM task_schedules WHERE task_id = ?', [taskId]);
  },

  /** True for the one caller that may make the next task; a claim left by a server that stopped is free again after five minutes. */
  async claimSchedule(taskId) {
    const [result] = await this.pool.query('UPDATE task_schedules SET claimed_at = UTC_TIMESTAMP() WHERE task_id = ? AND (claimed_at IS NULL OR claimed_at < UTC_TIMESTAMP() - INTERVAL 5 MINUTE)', [taskId]);
    return result.affectedRows > 0;
  },

  /** Marks the agent run as made; true for the one caller that did. */
  async claimRun(taskId, at) {
    const [result] = await this.pool.query('UPDATE task_schedules SET ran_at = ? WHERE task_id = ? AND ran_at IS NULL', [sqlTime(new Date(at)), taskId]);
    return result.affectedRows > 0;
  }
};
