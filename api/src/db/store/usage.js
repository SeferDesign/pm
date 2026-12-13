import { sqlTime } from './shared.js';

// What agents used (tokens and an estimated cost), per day, model and branch: part of the flat MySqlStore API (see ../store.js).
export const usageMethods = {
  /**
   * Replaces what one Mac (`host`) reported for one provider from `from` to `to` (days) with `rows`: { day, model, branch, input_tokens,
   * output_tokens, cache_read_tokens, cache_creation_tokens, messages, sessions, cost_usd }. The agent always sends the whole window it
   * scanned, so sending it again changes nothing, and a day that has nothing left in it is emptied.
   */
  async replaceUsage({ host, provider, from, to, rows }) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query('DELETE FROM agent_usage WHERE host = ? AND provider = ? AND day BETWEEN ? AND ?', [host, provider, from, to]);
      for (const row of rows) {
        await connection.query(`INSERT INTO agent_usage (host, provider, day, model, branch, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, messages, sessions, cost_usd, updated_at)
          VALUES (?) ON DUPLICATE KEY UPDATE input_tokens = VALUES(input_tokens), output_tokens = VALUES(output_tokens), cache_read_tokens = VALUES(cache_read_tokens),
          cache_creation_tokens = VALUES(cache_creation_tokens), messages = VALUES(messages), sessions = VALUES(sessions), cost_usd = VALUES(cost_usd)`,
        [[host, provider, row.day, row.model, row.branch || '', row.input_tokens, row.output_tokens, row.cache_read_tokens, row.cache_creation_tokens, row.messages, row.sessions, row.cost_usd ?? null, sqlTime()]]);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  /** Usage rows for the days from `from` to `to`, oldest first. Tokens are numbers; `cost_usd` is null for a model with no price. */
  async listUsage({ from, to }) {
    const rows = await this.query(`SELECT host, provider, DATE_FORMAT(day, '%Y-%m-%d') AS day, model, branch, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
        messages, sessions, cost_usd FROM agent_usage WHERE day BETWEEN ? AND ? ORDER BY day, id`, [from, to]);
    return rows.map((row) => ({
      ...row, input_tokens: Number(row.input_tokens), output_tokens: Number(row.output_tokens), cache_read_tokens: Number(row.cache_read_tokens), cache_creation_tokens: Number(row.cache_creation_tokens),
      messages: Number(row.messages), sessions: Number(row.sessions), cost_usd: row.cost_usd === null ? null : Number(row.cost_usd)
    }));
  }
};
