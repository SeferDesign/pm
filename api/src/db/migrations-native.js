// Migrations for tasks that live in pm (SDC-288), numbered on from schema.js (a file is kept to a size). Never edit one that has shipped; add another.
export const nativeMigrations = [
  // A project's `task_key` is the front of its tasks' identifiers (SDC-12); the numbers come from `task_counters`, one row per key, so projects that
  // share a key never hand out the same identifier.
  [107, 'ALTER TABLE projects ADD COLUMN task_key VARCHAR(10) NULL AFTER slug'],
  [108, `CREATE TABLE IF NOT EXISTS task_counters (
    task_key VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    last_number INT UNSIGNED NOT NULL DEFAULT 0
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // The comments on a task made in pm (every other source keeps its own at the source and pm reads them live).
  [109, `CREATE TABLE IF NOT EXISTS task_comments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    user_id INT NULL,
    author VARCHAR(255) NULL,
    body MEDIUMTEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    edited_at DATETIME NULL,
    INDEX task_comments_task_idx (task_id, id),
    CONSTRAINT task_comments_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`]
];
