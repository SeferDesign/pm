import { sqlTime, isoTime } from './shared.js';

const presentScope = (scope) => ({
  scope: scope.scope, project_id: scope.project_id, name: scope.name, message: scope.message, attempted_at: isoTime(scope.attempted_at), last_ok_at: isoTime(scope.last_ok_at)
});

// Sync and settings: part of the flat MySqlStore API (see ../store.js).
export const syncSettingsMethods = {
  async syncStarted(source) {
    await this.pool.query(`INSERT INTO sync_runs (source, started_at) VALUES (?, UTC_TIMESTAMP())
      ON DUPLICATE KEY UPDATE started_at = UTC_TIMESTAMP()`, [source]);
  },

  /** `rate` is the lowest API allowance seen during the run, `{ remaining, limit, resets_at }`, or null when none was seen. */
  async syncFinished(source, { ok, count = 0, message = null, rate = null }) {
    await this.pool.query(`UPDATE sync_runs SET finished_at = UTC_TIMESTAMP(), ok = ?, item_count = ?, message = ?,
      last_ok_at = IF(?, UTC_TIMESTAMP(), last_ok_at),
      rate_remaining = COALESCE(?, rate_remaining), rate_limit = COALESCE(?, rate_limit), rate_resets_at = COALESCE(?, rate_resets_at)
      WHERE source = ?`,
    [ok, count, message ? String(message).slice(0, 4000) : null, ok, rate?.remaining ?? null, rate?.limit ?? null, rate?.resets_at ? sqlTime(new Date(rate.resets_at)) : null, source]);
  },

  /** How one project's read of a source went (its scope), kept so a failing project can be named. */
  async syncScopeResult(scope, { source, projectId = null, name = null, ok, count = 0, message = null }) {
    await this.pool.query(`INSERT INTO sync_scopes (scope, source, project_id, name, ok, message, item_count, attempted_at, last_ok_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), IF(?, UTC_TIMESTAMP(), NULL))
      ON DUPLICATE KEY UPDATE project_id = VALUES(project_id), name = VALUES(name), ok = VALUES(ok), message = VALUES(message),
        item_count = VALUES(item_count), attempted_at = UTC_TIMESTAMP(), last_ok_at = IF(?, UTC_TIMESTAMP(), last_ok_at)`,
    [scope, source, projectId, name, ok, message ? String(message).slice(0, 4000) : null, count, ok, ok]);
  },

  /** Forgets the projects of a source that are no longer read (removed from it). */
  async pruneSyncScopes(source, liveScopes) {
    if (!liveScopes.length) await this.pool.query('DELETE FROM sync_scopes WHERE source = ?', [source]);
    else await this.pool.query('DELETE FROM sync_scopes WHERE source = ? AND scope NOT IN (?)', [source, liveScopes]);
  },

  /** Each source's last run, with how much allowance it had left and the projects that did not read. */
  async listSyncRuns() {
    const [runs, scopes] = await Promise.all([this.query('SELECT * FROM sync_runs ORDER BY source'), this.query('SELECT * FROM sync_scopes WHERE ok = FALSE OR message IS NOT NULL ORDER BY source, name')]);
    return runs.map((row) => ({
      ...row, ok: Boolean(row.ok), started_at: isoTime(row.started_at), finished_at: isoTime(row.finished_at), last_ok_at: isoTime(row.last_ok_at), rate_resets_at: isoTime(row.rate_resets_at),
      problems: scopes.filter((scope) => scope.source === row.source && !scope.ok).map(presentScope),
      // Read, but not in full (a token without the permission to read a pull request's checks, say).
      notes: scopes.filter((scope) => scope.source === row.source && scope.ok).map(presentScope)
    }));
  },
};
