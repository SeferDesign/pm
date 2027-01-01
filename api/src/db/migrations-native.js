// Migrations for tasks that live in pm (SDC-288), numbered on from schema.js (a file is kept to a size). Never edit one that has shipped; add another.
import { deriveAbbreviation } from '../abbreviation.js';

// The one person who uses this pm (`pm_name`) beside what a connected Linear account calls them (`alias`, and `pattern` to search JSON for it).
// Empty when pm has more than one user, as nothing says which of them a Linear account is.
const linearAliases = `(SELECT a.login AS alias, REPLACE(REPLACE(a.login, '%', '\\\\%'), '_', '\\\\_') AS pattern, TRIM(CONCAT_WS(' ', NULLIF(TRIM(u.first_name), ''), NULLIF(TRIM(u.last_name), ''))) AS pm_name
    FROM accounts a JOIN users u ON (SELECT COUNT(*) FROM users) = 1
    WHERE a.provider = 'linear' HAVING pm_name <> '' AND pm_name <> alias) n`;

export const nativeMigrations = [
  // A project's `task_key` is the front of its tasks' identifiers (SDC-12); the numbers come from `task_counters`, one row per key, so projects that
  // share a key never hand out the same identifier.
  [109, 'ALTER TABLE projects ADD COLUMN task_key VARCHAR(10) NULL AFTER slug'],
  [110, `CREATE TABLE IF NOT EXISTS task_counters (
    task_key VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    last_number INT UNSIGNED NOT NULL DEFAULT 0
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // The comments on a task made in pm (every other source keeps its own at the source and pm reads them live).
  [111, `CREATE TABLE IF NOT EXISTS task_comments (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A task moved to pm from Linear keeps its id and number; the address it had there stays for the link back, and an old link to it finds it.
  [112, 'ALTER TABLE tasks ADD COLUMN legacy_url VARCHAR(1024) NULL'],
  // What a conversion of a project's Linear tasks changed, so it can be undone: the project's old settings, each task's old source, scope,
  // keys and address, and the other tasks (subtasks, pull requests) whose link to a converted task was rewritten. `follow_up` is what was done
  // afterwards, task by task: comments and pictures copied, and the state each Linear issue was moved from and to.
  [113, `CREATE TABLE IF NOT EXISTS task_conversions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT UNSIGNED NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'converted',
    previous JSON NULL,
    summary JSON NULL,
    items LONGTEXT NOT NULL,
    relinks LONGTEXT NOT NULL,
    follow_up LONGTEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    undone_at DATETIME NULL,
    INDEX task_conversions_project_idx (project_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A client is no longer tied to a Linear initiative (Linear is a source like the others). A color that came from the initiative becomes the client's own first,
  // so no client changes color, and then the tie goes.
  [114, `UPDATE clients SET color = LOWER(JSON_UNQUOTE(JSON_EXTRACT(linear_initiative, '$.color')))
    WHERE color IS NULL AND linear_initiative IS NOT NULL AND JSON_UNQUOTE(JSON_EXTRACT(linear_initiative, '$.color')) REGEXP '^#[0-9a-fA-F]{6}$'`],
  [115, 'ALTER TABLE clients DROP COLUMN linear_initiative'],
  // The projects' Linear tasks have all been moved to pm, and the tool that moved them (and could undo it) is gone, so its record goes too. The tasks keep
  // `legacy_url`, the address each had in Linear.
  [116, 'DROP TABLE IF EXISTS task_conversions'],
  // What an agent asked when its turn ended on a question, as a card to decide from (SDC-303, decisions.js): { title, body, options, images }.
  [117, 'ALTER TABLE task_threads ADD COLUMN question JSON NULL AFTER reason'],
  // Whether an iPhone or iPad wants the Needs Me count on pm's icon (SDC-317), and what it was last pushed and when.
  [118, 'ALTER TABLE push_devices ADD COLUMN badge BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN badge_count INT NULL, ADD COLUMN badge_sent_at DATETIME NULL'],
  // Recurring tasks and timed agents (SDC-320, schedules.js): one row per open task that has either, which moves to the next task of a series.
  [119, `CREATE TABLE IF NOT EXISTS task_schedules (
    task_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    repeat_rule JSON NULL,
    show_days SMALLINT UNSIGNED NULL,
    agent JSON NULL,
    zone VARCHAR(64) NULL,
    user_id INT NULL,
    ran_at DATETIME NULL,
    launch_id BIGINT UNSIGNED NULL,
    run_error VARCHAR(500) NULL,
    claimed_at DATETIME NULL,
    CONSTRAINT task_schedules_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // The day a task first shows in lists (a task of a series can stay out of them until near its due day).
  [120, 'ALTER TABLE tasks ADD COLUMN show_on DATE NULL AFTER planned_for'],
  // The Message-ID of a connected email's latest message, which Mail and Mimestream open it by (NULL until it is next read from Gmail).
  [121, 'ALTER TABLE task_emails ADD COLUMN message_id VARCHAR(998) NULL AFTER from_email'],
  // Descriptions made from an email linked to Gmail as /mail/u/<address>/, which is a 404: rewrite them to ?authuser=<address>.
  [122, `UPDATE tasks SET body = REGEXP_REPLACE(body, 'https://mail[.]google[.]com/mail/u/([^/ )#?]+(%40|@)[^/ )#?]+)/#all/', 'https://mail.google.com/mail/?authuser=$1#all/'), updated_at = updated_at
    WHERE body LIKE '%https://mail.google.com/mail/u/%'`],
  // Which machine's agent has a launch, and whether it is the standby, so work left by one that went quiet can be given to the other (SDC-220).
  [123, 'ALTER TABLE launches ADD COLUMN claimed_by VARCHAR(255) NULL AFTER claimed_at, ADD COLUMN claimed_standby TINYINT(1) NULL AFTER claimed_by'],
  // Email and running things on the Mac became scopes of their own. What could write before keeps both; a read-only one loses email.
  [124, "UPDATE oauth_grants SET scope = 'read write email run' WHERE scope = 'read write'"],
  [125, "UPDATE api_keys SET scope = 'read write email run' WHERE scope = 'read write'"],
  // Tasks moved from Linear kept the name Linear had for you, so starting one added you a second time, under your pm name (SDC-340). Where a task
  // names both, the Linear one goes; anywhere else it becomes the pm one, on tasks made in pm and their comments.
  [126, `UPDATE tasks t JOIN ${linearAliases} ON JSON_CONTAINS(t.assignees, JSON_QUOTE(n.alias)) AND JSON_CONTAINS(t.assignees, JSON_QUOTE(n.pm_name))
    SET t.assignees = JSON_REMOVE(t.assignees, JSON_UNQUOTE(JSON_SEARCH(t.assignees, 'one', n.pattern))), t.updated_at = t.updated_at WHERE t.source = 'pm'`],
  [127, `UPDATE tasks t JOIN ${linearAliases} ON JSON_CONTAINS(t.assignees, JSON_QUOTE(n.alias))
    SET t.assignees = JSON_SET(t.assignees, JSON_UNQUOTE(JSON_SEARCH(t.assignees, 'one', n.pattern)), n.pm_name), t.updated_at = t.updated_at WHERE t.source = 'pm'`],
  [128, `UPDATE tasks t JOIN ${linearAliases} ON t.author = n.alias SET t.author = n.pm_name, t.updated_at = t.updated_at WHERE t.source = 'pm'`],
  [129, `UPDATE task_comments c JOIN ${linearAliases} ON c.author = n.alias SET c.author = n.pm_name, c.updated_at = c.updated_at`],
  // When the client was last sent an update (their weekly summary copied), for the client's page.
  [130, 'ALTER TABLE clients ADD COLUMN update_sent_at DATETIME NULL'],
  // AI review (ai-review.js): a project turns it on (off unless turned on) and may name the provider and model that review; a task can
  // choose for itself (NULL follows the project). Each review is of one commit of a pull request.
  [131, `ALTER TABLE projects ADD COLUMN ai_review BOOLEAN NOT NULL DEFAULT FALSE AFTER finish_on_merge,
    ADD COLUMN review_provider VARCHAR(64) NULL AFTER ai_review, ADD COLUMN review_model VARCHAR(64) NULL AFTER review_provider`],
  [132, 'ALTER TABLE tasks ADD COLUMN ai_review_override BOOLEAN NULL AFTER auto_merge_override'],
  [133, `CREATE TABLE IF NOT EXISTS reviews (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    pr_url VARCHAR(512) NOT NULL,
    head_sha VARCHAR(64) NOT NULL,
    status VARCHAR(8) NOT NULL DEFAULT 'running',
    launch_id BIGINT UNSIGNED NULL,
    provider VARCHAR(64) NULL,
    model VARCHAR(64) NULL,
    auto BOOLEAN NOT NULL DEFAULT FALSE,
    thread_id VARCHAR(64) NULL,
    link VARCHAR(1024) NULL,
    findings JSON NULL,
    meets_task TEXT NULL,
    error VARCHAR(1024) NULL,
    sent JSON NULL,
    sent_at DATETIME NULL,
    dismissed_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME NULL,
    INDEX reviews_task_idx (task_id, id),
    CONSTRAINT reviews_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A client's short name (abbreviation.js), unique among clients; those there already are given one, the oldest first.
  [134, 'ALTER TABLE clients ADD COLUMN abbreviation VARCHAR(3) NULL AFTER name, ADD UNIQUE INDEX clients_abbreviation_unique (abbreviation)'],
  [135, async (connection) => {
    const [clients] = await connection.query('SELECT id, name, abbreviation FROM clients ORDER BY id');
    const taken = clients.map((client) => client.abbreviation).filter(Boolean);
    for (const client of clients.filter((item) => !item.abbreviation)) {
      const abbreviation = deriveAbbreviation(client.name, taken);
      taken.push(abbreviation);
      await connection.query('UPDATE clients SET abbreviation = ?, updated_at = updated_at WHERE id = ?', [abbreviation, client.id]);
    }
  }],
  // A project can have failing checks and review findings sent back to the agent that wrote the pull request (auto-fix.js), and each
  // time is kept, so it is sent once for a commit and only a few times for a pull request.
  [136, 'ALTER TABLE projects ADD COLUMN auto_fix BOOLEAN NOT NULL DEFAULT FALSE AFTER ai_review'],
  [137, `CREATE TABLE IF NOT EXISTS pr_fixes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    pr_url VARCHAR(512) NOT NULL,
    head_sha VARCHAR(64) NOT NULL,
    kind VARCHAR(8) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY pr_fixes_unique (task_id, pr_url, head_sha, kind),
    CONSTRAINT pr_fixes_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // The Tonight queue (overnight.js). `held`: the task lives at another source, which is not written to until you say so.
  [138, `CREATE TABLE IF NOT EXISTS overnight_runs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NULL,
    action VARCHAR(16) NOT NULL,
    note TEXT NULL,
    repo VARCHAR(1024) NULL,
    zone VARCHAR(64) NOT NULL,
    held BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(16) NOT NULL DEFAULT 'queued',
    run_at DATETIME NOT NULL,
    launch_id BIGINT UNSIGNED NULL,
    asked BOOLEAN NOT NULL DEFAULT FALSE,
    report JSON NULL,
    error VARCHAR(500) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME NULL,
    finished_at DATETIME NULL,
    CONSTRAINT overnight_runs_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    INDEX overnight_runs_status_idx (status, run_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // When each agent thread was working, for the day's timeline (day-timeline.js).
  [139, `CREATE TABLE IF NOT EXISTS agent_spans (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    thread_id VARCHAR(64) NOT NULL,
    started_at DATETIME NOT NULL,
    ended_at DATETIME NULL,
    CONSTRAINT agent_spans_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    INDEX agent_spans_thread_idx (task_id, thread_id, ended_at),
    INDEX agent_spans_time_idx (started_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`]
];
