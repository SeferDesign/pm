import { agentTypeOfAction, isoTime, json, presentLaunch, presentRun, progressChars, progressKept } from './shared.js';
import { launchWaiter } from '../../launch-wait.js';

// Launches: part of the flat MySqlStore API (see ../store.js).
export const launchesMethods = {
  async createLaunch({ taskId = null, projectId = null, action, title, options = null }) {
    const [result] = await this.pool.query('INSERT INTO launches (task_id, project_id, action, title, options) VALUES (?, ?, ?, ?, ?)',
      [taskId, projectId, action, String(title || '').slice(0, 1024), options ? JSON.stringify(options) : null]);
    // A claim the agent is holding answers now.
    launchWaiter.wake();
    return this.getLaunch(result.insertId);
  },

  async getLaunch(id) {
    const [row] = await this.query('SELECT * FROM launches WHERE id = ?', [Number(id) || 0]);
    return presentLaunch(row);
  },

  /** The latest ask for a recommendation with this key (recommend.js) that is waiting, being answered or answered; null when there is none. */
  async findRecommendation(key) {
    const [row] = await this.query("SELECT * FROM launches WHERE action = 'ai' AND status IN ('queued', 'running', 'done') AND JSON_UNQUOTE(JSON_EXTRACT(options, '$.key')) = ? ORDER BY id DESC LIMIT 1", [key]);
    return row ? presentLaunch(row) : null;
  },

  /**
   * Launches are a queue, not a history: finished ones go after 30 days. The exceptions are the agents' (T3 Code, Claude Code,
   * Codex, research and design), which are the history of what was tried on a task and how it went, and a T3 thread's link is how pm finds the
   * thread for a task again: those are kept for a year. A read of a thread's last message holds the agent's words, so it goes after a day.
   */
  async pruneLaunches() {
    const [result] = await this.pool.query(`DELETE FROM launches WHERE status IN ('done', 'failed', 'expired') AND (
      (finished_at < UTC_TIMESTAMP() - INTERVAL 30 DAY AND action NOT IN ('t3', 'claude', 'codex', 'research', 'design'))
      OR finished_at < UTC_TIMESTAMP() - INTERVAL 365 DAY
      OR (action = 'read-thread' AND finished_at < UTC_TIMESTAMP() - INTERVAL 1 DAY))`);
    return result.affectedRows;
  },

  /** Agent launches (newest first), each with the thread it started when pm follows one: a task's, or every task's in the last `days`. */
  async listAgentRuns({ taskId = null, days = null, limit = 500 } = {}) {
    const where = ["l.action IN ('t3', 'claude', 'codex')"];
    const values = [];
    if (taskId !== null) { where.push('l.task_id = ?'); values.push(Number(taskId)); }
    if (days !== null) { where.push('l.created_at > UTC_TIMESTAMP() - INTERVAL ? DAY'); values.push(Number(days)); }
    const rows = await this.query(`SELECT l.id, l.task_id, l.project_id, l.action, l.title, l.status, l.message, l.result_url, l.options, l.created_at, l.finished_at,
        t.title AS task_title, th.status AS thread_row_status, th.pr_url, th.pr_state, th.checked_at AS thread_checked_at
      FROM launches l LEFT JOIN tasks t ON t.id = l.task_id LEFT JOIN task_threads th ON th.task_id = l.task_id AND th.link = l.result_url
      WHERE ${where.join(' AND ')} ORDER BY l.id DESC LIMIT ?`, [...values, Number(limit)]);
    return rows.map((row) => ({ ...row, options: row.options ? json(row.options) : null, created_at: isoTime(row.created_at), finished_at: isoTime(row.finished_at), thread_checked_at: isoTime(row.thread_checked_at) }));
  },

  /**
   * The AI's research and design runs on a task, for its Agents section (SDC-286): the ones still queued or running, and the latest that
   * ended in the last week, newest first. Each says where it is and what it has done so far (the steps `pm agent` sent while it ran).
   */
  async listBackgroundRuns(taskId, { days = 7, limit = 5 } = {}) {
    const rows = await this.query(`SELECT id, action, status, message, options, progress, created_at, claimed_at, finished_at FROM launches
      WHERE task_id = ? AND action IN ('research', 'design')
        AND (status IN ('queued', 'running') OR finished_at > UTC_TIMESTAMP() - INTERVAL ? DAY)
      ORDER BY id DESC LIMIT ?`, [Number(taskId), Number(days), Number(limit)]);
    return rows.map(presentRun);
  },

  /**
   * Each task's latest research or design run that is queued, running or done (one that failed leaves the answer before it standing),
   * as a Map of task id to launch: what Needs Me reads to say the AI has answered (research.js, `awaitsYou`).
   */
  async latestAgentRuns() {
    const rows = await this.query(`SELECT l.id, l.task_id, l.action, l.status, l.created_at FROM launches l
      JOIN (SELECT MAX(id) AS id FROM launches WHERE task_id IS NOT NULL AND action IN ('research', 'design') AND status IN ('queued', 'running', 'done') GROUP BY task_id) latest ON latest.id = l.id`);
    return new Map(rows.map((row) => [Number(row.task_id), { ...row, created_at: isoTime(row.created_at) }]));
  },

  /** The same for one task, with everything about the run (its answer too). */
  async latestAgentRun(taskId) {
    const [row] = await this.query("SELECT * FROM launches WHERE task_id = ? AND action IN ('research', 'design') AND status IN ('queued', 'running', 'done') ORDER BY id DESC LIMIT 1", [Number(taskId)]);
    return presentLaunch(row);
  },

  /** 'research' or 'design': the latest of those you started on the task yourself (not by replying to the AI), or null. */
  async startedAgentAction(taskId) {
    const [row] = await this.query("SELECT action FROM launches WHERE task_id = ? AND action IN ('research', 'design') AND JSON_EXTRACT(options, '$.reply_to') IS NULL ORDER BY id DESC LIMIT 1", [Number(taskId)]);
    return row?.action ?? null;
  },

  /** Adds lines to what a running research, design or update has done (only while it runs); keeps the latest few. Returns the launch. */
  async addLaunchProgress(id, lines, fraction) {
    const launch = await this.getLaunch(id);
    if (!launch || launch.status !== 'running') return launch;
    const at = new Date().toISOString();
    const added = lines.map((text) => ({ at, text: String(text).slice(0, progressChars), ...(fraction !== undefined && { fraction }) }));
    const steps = [...(Array.isArray(launch.progress) ? launch.progress : []), ...added].slice(-progressKept);
    await this.pool.query("UPDATE launches SET progress = ? WHERE id = ? AND status = 'running'", [JSON.stringify(steps), launch.id]);
    return this.getLaunch(launch.id);
  },

  /**
   * Hands the oldest queued launch to one agent. The conditional update makes sure two agents never get the same one. `actions` limits
   * what it may have (null: anything). `takeOver` lists the actions to take from the other agent when it went quiet while running them.
   */
  async claimLaunch({ host = null, standby = false, actions = null, takeOver = null } = {}) {
    // Launches nobody picked up within ten minutes are stale: running them now would surprise you. An answer you asked for in a comment
    // (`reply_to`) is different: it waits up to three days for the Mac to come back.
    await this.pool.query(`UPDATE launches SET status = 'expired', finished_at = UTC_TIMESTAMP()
      WHERE status = 'queued' AND created_at < UTC_TIMESTAMP() - INTERVAL IF(JSON_EXTRACT(options, '$.reply_to') IS NULL, 10, 4320) MINUTE`);
    // A message that waits for a reply stays running until the agent has it. One still waiting after three hours was lost with its agent (the
    // agent gives up on a reply after two): it ends here, so whoever sent it is told, and it can be pruned.
    await this.pool.query(`UPDATE launches SET status = 'failed', message = 'Mac helper stopped before the agent replied', finished_at = UTC_TIMESTAMP()
      WHERE status = 'running' AND action = 'message' AND claimed_at < UTC_TIMESTAMP() - INTERVAL 3 HOUR`);
    // An update runs for minutes in the agent and finishes when it is done; one still running after three hours was lost with its agent.
    await this.pool.query(`UPDATE launches SET status = 'failed', message = 'Mac helper stopped before the update finished', finished_at = UTC_TIMESTAMP()
      WHERE status = 'running' AND action = 'update' AND claimed_at < UTC_TIMESTAMP() - INTERVAL 3 HOUR`);
    // The agent remembers the AI's work only while it runs: one restarted never finishes it, and research and design would block new ones.
    await this.pool.query(`UPDATE launches SET status = 'failed', message = 'Mac helper stopped before the AI finished', finished_at = UTC_TIMESTAMP()
      WHERE status = 'running' AND action IN ('research', 'design', 'ai', 'plan', 'review') AND claimed_at < UTC_TIMESTAMP() - INTERVAL 3 HOUR`);
    const only = actions ? ' AND action IN (?)' : '';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const [next] = await this.query(`SELECT id FROM launches WHERE status = 'queued'${only} ORDER BY id LIMIT 1`, actions ? [actions] : []);
      if (!next) break;
      const [result] = await this.pool.query("UPDATE launches SET status = 'running', claimed_at = UTC_TIMESTAMP(), claimed_by = ?, claimed_standby = ? WHERE id = ? AND status = 'queued'", [host, standby ? 1 : 0, next.id]);
      if (result.affectedRows) return this.getLaunch(next.id);
    }
    if (!takeOver) return null;
    const theirs = [standby ? 0 : 1, takeOver];
    const [left] = await this.query("SELECT id FROM launches WHERE status = 'running' AND claimed_standby = ? AND action IN (?) ORDER BY id LIMIT 1", theirs);
    if (!left) return null;
    const [result] = await this.pool.query(`UPDATE launches SET claimed_at = UTC_TIMESTAMP(), claimed_by = ?, claimed_standby = ?, progress = NULL
      WHERE id = ? AND status = 'running' AND claimed_standby = ? AND action IN (?)`, [host, standby ? 1 : 0, left.id, ...theirs]);
    return result.affectedRows ? this.getLaunch(left.id) : null;
  },

  /** The launches this machine claimed and has not finished, for an agent that has just started (launch-recovery.js). */
  async listClaimedLaunches({ host, standby }) {
    const rows = await this.query("SELECT * FROM launches WHERE status = 'running' AND claimed_by <=> ? AND claimed_standby = ? ORDER BY id", [host, standby ? 1 : 0]);
    return rows.map(presentLaunch);
  },

  /** Puts a running launch back in the queue, as new (so it does not expire), with the options given. */
  async requeueLaunch(id, options) {
    await this.pool.query("UPDATE launches SET status = 'queued', created_at = UTC_TIMESTAMP(), claimed_at = NULL, claimed_by = NULL, progress = NULL, options = ? WHERE id = ? AND status = 'running'", [JSON.stringify(options), id]);
    launchWaiter.wake();
  },

  /** Whether the Mac's agent is in the middle of a plan or a question, during which it asks for nothing else. */
  async macBusy(seconds) {
    const [row] = await this.query("SELECT 1 AS busy FROM launches WHERE status = 'running' AND claimed_standby = 0 AND action IN ('ai', 'plan') AND claimed_at > UTC_TIMESTAMP() - INTERVAL ? SECOND LIMIT 1", [seconds]);
    return Boolean(row);
  },

  /** Whether a launch is waiting for an agent (a held claim looks, in case another API process queued it). */
  async hasQueuedLaunch(actions = null) {
    const [row] = await this.query(`SELECT 1 AS queued FROM launches WHERE status = 'queued'${actions ? ' AND action IN (?)' : ''} LIMIT 1`, actions ? [actions] : []);
    return Boolean(row);
  },

  /** Whether an update of pm's own apps is queued or running (a second would only repeat it). */
  async hasOpenUpdate() {
    const [row] = await this.query("SELECT 1 AS open FROM launches WHERE action = 'update' AND status IN ('queued', 'running') LIMIT 1");
    return Boolean(row);
  },

  /** Whether a launch of this kind is queued or running for the task (a second research would only repeat the first). */
  async hasOpenLaunch(taskId, action) {
    const [row] = await this.query("SELECT 1 AS open FROM launches WHERE task_id = ? AND action = ? AND status IN ('queued', 'running') LIMIT 1", [taskId, action]);
    return Boolean(row);
  },

  /** Whether the AI was already started on this comment of the task (a reply to it, from pm or from a webhook, whichever came first). */
  async hasReplyLaunch(taskId, commentId) {
    const [row] = await this.query("SELECT 1 AS found FROM launches WHERE task_id = ? AND action IN ('research', 'design') AND JSON_UNQUOTE(JSON_EXTRACT(options, '$.reply_to')) = ? LIMIT 1", [taskId, String(commentId)]);
    return Boolean(row);
  },

  /** The type of agent ('coding', 'research' or 'design') the task's latest launch was, or null when it has had none. */
  async lastAgentType(taskId) {
    const [row] = await this.query("SELECT action FROM launches WHERE task_id = ? AND action IN ('t3', 'claude', 'codex', 'research', 'design') ORDER BY id DESC LIMIT 1", [taskId]);
    return row ? agentTypeOfAction[row.action] ?? null : null;
  },

  /** The same for each project (the latest launch on any of its tasks): a Map of project id to 'coding', 'research' or 'design'. */
  async lastAgentTypes() {
    const rows = await this.query(`SELECT l.project_id, l.action FROM launches l
      JOIN (SELECT MAX(id) AS id FROM launches WHERE project_id IS NOT NULL AND action IN ('t3', 'claude', 'codex', 'research', 'design') GROUP BY project_id) latest ON latest.id = l.id`);
    return new Map(rows.map((row) => [Number(row.project_id), agentTypeOfAction[row.action]]));
  },

  /** The text of the latest messages sent to agent threads (newest first), for the skills used lately. */
  async recentMessageTexts(limit = 100) {
    const rows = await this.query("SELECT options FROM launches WHERE action = 'message' ORDER BY id DESC LIMIT ?", [Number(limit)]);
    return rows.map((row) => (row.options ? json(row.options) : null)?.text).filter((text) => typeof text === 'string');
  },

  /** The branch an agent actually started on, when the one queued was taken already (a recurring task's earlier round): later rounds count from it. */
  async setLaunchBranch(id, branch) {
    await this.pool.query("UPDATE launches SET options = JSON_SET(COALESCE(options, JSON_OBJECT()), '$.branch', ?) WHERE id = ?", [branch, id]);
  },

  async finishLaunch(id, { ok, message, url, output = null }) {
    await this.pool.query("UPDATE launches SET status = ?, message = ?, result_url = ?, output = ?, finished_at = UTC_TIMESTAMP() WHERE id = ? AND status IN ('running', 'queued')",
      [ok ? 'done' : 'failed', message ? String(message).slice(0, 4000) : null, url || null, output == null ? null : JSON.stringify(output), id]);
    return this.getLaunch(id);
  },
};
