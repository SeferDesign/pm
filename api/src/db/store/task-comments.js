import { isoTime, sqlTime } from './shared.js';

const present = (row) => (row ? {
  id: Number(row.id), task_id: Number(row.task_id), user_id: row.user_id === null ? null : Number(row.user_id), author: row.author ?? null, body: row.body,
  created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at), edited_at: isoTime(row.edited_at)
} : null);

// The comments on a task made in pm (SDC-288): part of the flat MySqlStore API (see ../store.js).
export const taskCommentsMethods = {
  /** A task's comments, oldest first. */
  async listTaskComments(taskId) {
    return (await this.query('SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at, id', [taskId])).map(present);
  },

  async getTaskComment(taskId, id) {
    const [row] = await this.query('SELECT * FROM task_comments WHERE task_id = ? AND id = ?', [taskId, id]);
    return present(row);
  },

  async addTaskComment(taskId, { body, author = null, user_id = null, at = new Date() }) {
    const [result] = await this.pool.query('INSERT INTO task_comments (task_id, user_id, author, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [taskId, user_id, author ? String(author).slice(0, 255) : null, body, sqlTime(new Date(at)), sqlTime(new Date(at))]);
    return this.getTaskComment(taskId, result.insertId);
  },

  async updateTaskComment(taskId, id, { body }) {
    await this.pool.query('UPDATE task_comments SET body = ?, updated_at = ?, edited_at = ? WHERE task_id = ? AND id = ?', [body, sqlTime(), sqlTime(), taskId, id]);
    return this.getTaskComment(taskId, id);
  },

  async deleteTaskComment(taskId, id) {
    const [result] = await this.pool.query('DELETE FROM task_comments WHERE task_id = ? AND id = ?', [taskId, id]);
    return result.affectedRows > 0;
  },

  /** What a task says about its comments (how many, the newest one's time and author) from the comments it holds. Comments written in pm are the person's own (`mine`); copied ones are not. */
  async refreshCommentActivity(taskId, { mine = true } = {}) {
    const [count] = await this.query('SELECT COUNT(*) AS total FROM task_comments WHERE task_id = ?', [taskId]);
    const [last] = await this.query('SELECT author, created_at FROM task_comments WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', [taskId]);
    await this.pool.query('UPDATE tasks SET comment_count = ?, last_comment_at = ?, last_comment_by = ?, last_comment_mine = ? WHERE id = ?',
      [Number(count.total), last?.created_at ?? null, last?.author ?? null, last ? (mine ? 1 : 0) : null, taskId]);
  }
};
