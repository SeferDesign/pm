// Planning ahead on a schedule: each automatic run is recorded once, so it is not made twice and its plan can be told about when it is ready.
// Part of the flat MySqlStore API (see ../store.js).
export const autoPlansMethods = {
  /** Takes a run (a person, `day` or `week`, and the day it runs): true for the one caller that gets it, false when it was already taken. */
  async claimAutoPlan(userId, kind, runDay) {
    const [result] = await this.pool.query('INSERT IGNORE INTO auto_plan_runs (user_id, kind, run_day) VALUES (?, ?, ?)', [userId, kind, runDay]);
    return result.affectedRows > 0;
  },

  /** What came of a run: `plan_id`, `outcome` and whether it is `pending` (the plan waits for the AI). */
  async finishAutoPlan(userId, kind, runDay, { plan_id = null, outcome = null, pending = false } = {}) {
    await this.pool.query('UPDATE auto_plan_runs SET plan_id = ?, outcome = ?, pending = ? WHERE user_id = ? AND kind = ? AND run_day = ?', [plan_id, outcome, pending ? 1 : 0, userId, kind, runDay]);
  },

  /** The runs whose plan was still being drafted by the AI, oldest first. */
  async listPendingAutoPlans() {
    const rows = await this.query('SELECT user_id, kind, run_day, plan_id FROM auto_plan_runs WHERE pending = TRUE ORDER BY id');
    return rows.map((row) => ({ user_id: Number(row.user_id), kind: row.kind, run_day: String(row.run_day).slice(0, 10), plan_id: row.plan_id === null ? null : Number(row.plan_id) }));
  },

  /** Runs older than 90 days are dropped. */
  async pruneAutoPlans() {
    const [result] = await this.pool.query('DELETE FROM auto_plan_runs WHERE created_at < UTC_TIMESTAMP() - INTERVAL 90 DAY');
    return result.affectedRows;
  }
};
