import { presentClient, clientRow, countColumns } from './shared.js';

// Clients: part of the flat MySqlStore API (see ../store.js).
export const clientsMethods = {
  /** Clients by name. `status` is active, paused or done for just those, 'all' for every one; left out, it is every client not done. */
  async listClients({ status } = {}) {
    const rows = await this.query(`SELECT c.*,
        (SELECT COUNT(*) FROM projects p WHERE p.client_id = c.id AND p.status = 'active') AS project_count,
        ${countColumns}
      FROM clients c LEFT JOIN tasks t ON t.client_id = c.id
      ${status === 'all' ? '' : status ? 'WHERE c.status = ?' : "WHERE c.status <> 'done'"}
      GROUP BY c.id ORDER BY FIELD(c.status, 'active', 'paused', 'done'), c.name`, status && status !== 'all' ? [status] : []);
    const pauses = new Map((await this.listClientPauses({ status: 'open' })).map((pause) => [Number(pause.client_id), pause]));
    return rows.map((row) => {
      const pause = pauses.get(Number(row.id));
      return { ...presentClient(row), pause: pause ? { kind: pause.kind, starts_on: pause.starts_on, ends_on: pause.ends_on, handed_to: pause.handed_to } : null };
    });
  },

  async getClient(ref) {
    const [row] = await this.query('SELECT * FROM clients WHERE id = ? OR slug = ? LIMIT 1', [/^\d+$/.test(String(ref)) ? Number(ref) : -1, String(ref)]);
    return presentClient(row);
  },

  /** Forgets every tie between a pm client and a Biz client (they mean nothing in another Biz). */
  async clearBizTies() {
    const [result] = await this.pool.query('UPDATE clients SET biz_client_id = NULL WHERE biz_client_id IS NOT NULL');
    return result.affectedRows;
  },

  async getClientByBizId(bizClientId) {
    const [row] = await this.query('SELECT * FROM clients WHERE biz_client_id = ? LIMIT 1', [String(bizClientId)]);
    return presentClient(row);
  },

  async createClient(input) {
    const fields = clientRow(input);
    const [result] = await this.pool.query('INSERT INTO clients SET ?', [fields]);
    return this.getClient(result.insertId);
  },

  async updateClient(id, input) {
    const fields = clientRow(input);
    if (Object.keys(fields).length) await this.pool.query('UPDATE clients SET ? WHERE id = ?', [fields, id]);
    return this.getClient(id);
  },
};
