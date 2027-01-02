import { isoTime, json } from './shared.js';

// Emails a task was made from or connected to (SDC-255): part of the flat MySqlStore API (see ../store.js). Only the conversation's id, its subject
// and sender, who was on it and its latest Message-ID are kept; the mail itself stays at Gmail.
const present = (row) => ({
  id: Number(row.id), task_id: Number(row.task_id), account_id: Number(row.account_id), thread_id: row.thread_id, subject: row.subject,
  from_name: row.from_name, from_email: row.from_email, message_id: row.message_id, people: json(row.people), created_at: isoTime(row.created_at)
});

export const taskEmailsMethods = {
  /** Connects a conversation to a task (again, with a newer subject, when it already is). */
  async linkTaskEmail(taskId, { accountId, threadId, subject = '', fromName = null, fromEmail = null, people = [], messageId = null }) {
    await this.pool.query(`INSERT INTO task_emails (task_id, account_id, thread_id, subject, from_name, from_email, people, message_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE subject = VALUES(subject), from_name = VALUES(from_name), from_email = VALUES(from_email), people = VALUES(people), message_id = COALESCE(VALUES(message_id), message_id)`,
    [Number(taskId), Number(accountId), threadId, String(subject).slice(0, 500), fromName, fromEmail, JSON.stringify(people), messageId ? String(messageId).slice(0, 998) : null]);
    const [row] = await this.query('SELECT * FROM task_emails WHERE task_id = ? AND account_id = ? AND thread_id = ?', [Number(taskId), Number(accountId), threadId]);
    return present(row);
  },

  /** Keeps the Message-ID of a connection made without one (it is what a mail app opens a message by). */
  async setTaskEmailMessageId(id, messageId) {
    await this.pool.query('UPDATE task_emails SET message_id = ? WHERE id = ?', [String(messageId).slice(0, 998), Number(id)]);
  },

  /** Whether a connection was there to remove. */
  async unlinkTaskEmail(taskId, accountId, threadId) {
    const [result] = await this.pool.query('DELETE FROM task_emails WHERE task_id = ? AND account_id = ? AND thread_id = ?', [Number(taskId), Number(accountId), threadId]);
    return result.affectedRows > 0;
  },

  /** The conversations a task is connected to, newest first. */
  async listTaskEmails(taskId) {
    return (await this.query('SELECT * FROM task_emails WHERE task_id = ? ORDER BY created_at DESC, id DESC', [Number(taskId)])).map(present);
  },

  /** The conversations connected to tasks marked waiting (not snoozed, not finished), whose reply would end the wait. */
  async listWaitingEmailLinks() {
    return (await this.query(`SELECT e.task_id, e.account_id, e.thread_id, e.from_email, e.people, t.hold_since FROM task_emails e
      JOIN tasks t ON t.id = e.task_id JOIN clients c ON c.id = t.client_id LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.state <> 'done' AND t.hold = 'waiting' AND NOT COALESCE(t.snoozed, FALSE) AND t.hold_since IS NOT NULL
        AND c.status <> 'done' AND (p.id IS NULL OR p.status <> 'done') ORDER BY t.hold_since DESC, e.id LIMIT 100`))
      .map((row) => ({ task_id: Number(row.task_id), account_id: Number(row.account_id), thread_id: row.thread_id, from_email: row.from_email, people: json(row.people), hold_since: isoTime(row.hold_since) }));
  },

  /** The tasks a conversation is connected to: { task_id, title, state, client_id }. */
  async listEmailTasks(accountId, threadId) {
    return (await this.query(`SELECT t.id AS task_id, t.title, t.state, t.client_id FROM task_emails e JOIN tasks t ON t.id = e.task_id
      WHERE e.account_id = ? AND e.thread_id = ? ORDER BY e.id`, [Number(accountId), threadId])).map((row) => ({ ...row, task_id: Number(row.task_id), client_id: Number(row.client_id) }));
  },

  /** Who was on every connected conversation and the client of the task it led to, for suggesting a client: { client_id, people }. */
  async listEmailClientHistory() {
    return (await this.query('SELECT t.client_id, e.people FROM task_emails e JOIN tasks t ON t.id = e.task_id')).map((row) => ({ client_id: Number(row.client_id), people: json(row.people) }));
  }
};
