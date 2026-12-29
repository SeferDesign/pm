import { getPool } from './pool.js';
import { nativeMigrations } from './migrations-native.js';

// Numbered migrations, applied in order and recorded in schema_migrations. Never edit one that has shipped; add another.
export const migrations = [
  [1, `CREATE TABLE IF NOT EXISTS clients (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(120) NOT NULL,
    name VARCHAR(255) NOT NULL,
    color VARCHAR(16) NULL,
    notes_folder VARCHAR(255) NULL,
    archived BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE INDEX clients_slug_unique (slug)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [2, `CREATE TABLE IF NOT EXISTS projects (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id BIGINT UNSIGNED NOT NULL,
    slug VARCHAR(120) NOT NULL,
    name VARCHAR(255) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    description TEXT NULL,
    repo_path VARCHAR(1024) NULL,
    base_branch VARCHAR(255) NULL,
    github_repo VARCHAR(255) NULL,
    clickup_list_id VARCHAR(64) NULL,
    notes_file VARCHAR(512) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT projects_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    UNIQUE INDEX projects_client_slug_unique (client_id, slug),
    INDEX projects_status_idx (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [3, `CREATE TABLE IF NOT EXISTS tasks (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id BIGINT UNSIGNED NOT NULL,
    project_id BIGINT UNSIGNED NULL,
    source VARCHAR(16) NOT NULL,
    scope VARCHAR(255) NOT NULL,
    kind VARCHAR(16) NOT NULL DEFAULT 'task',
    external_id VARCHAR(512) NOT NULL,
    external_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    title VARCHAR(1024) NOT NULL,
    body MEDIUMTEXT NULL,
    status VARCHAR(64) NOT NULL DEFAULT 'open',
    state VARCHAR(16) NOT NULL DEFAULT 'open',
    url VARCHAR(1024) NULL,
    file VARCHAR(512) NULL,
    line INT NULL,
    section VARCHAR(255) NULL,
    labels JSON NULL,
    assignees JSON NULL,
    priority VARCHAR(32) NULL,
    due_date DATE NULL,
    source_updated_at DATETIME NULL,
    focus BOOLEAN NOT NULL DEFAULT FALSE,
    seen_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT tasks_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    CONSTRAINT tasks_project_fk FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
    UNIQUE INDEX tasks_external_key_unique (external_key),
    INDEX tasks_scope_seen_idx (scope, seen_at),
    INDEX tasks_state_idx (state, client_id, project_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [4, `CREATE TABLE IF NOT EXISTS launches (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NULL,
    project_id BIGINT UNSIGNED NULL,
    action VARCHAR(16) NOT NULL,
    title VARCHAR(1024) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'queued',
    message TEXT NULL,
    result_url VARCHAR(1024) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_at DATETIME NULL,
    finished_at DATETIME NULL,
    CONSTRAINT launches_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
    CONSTRAINT launches_project_fk FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
    INDEX launches_status_idx (status, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [5, `CREATE TABLE IF NOT EXISTS sync_runs (
    source VARCHAR(16) NOT NULL PRIMARY KEY,
    started_at DATETIME NULL,
    finished_at DATETIME NULL,
    ok BOOLEAN NOT NULL DEFAULT FALSE,
    item_count INT NOT NULL DEFAULT 0,
    message TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [6, `CREATE TABLE IF NOT EXISTS settings (
    name VARCHAR(64) NOT NULL PRIMARY KEY,
    value TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [7, `CREATE TABLE IF NOT EXISTS accounts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider VARCHAR(16) NOT NULL,
    external_id VARCHAR(64) NOT NULL,
    login VARCHAR(255) NOT NULL,
    name VARCHAR(255) NULL,
    avatar_url VARCHAR(1024) NULL,
    scopes VARCHAR(255) NULL,
    token_encrypted TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE INDEX accounts_provider_external_unique (provider, external_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [8, `ALTER TABLE projects
    ADD COLUMN github_account_id BIGINT UNSIGNED NULL AFTER github_repo,
    ADD COLUMN clickup_account_id BIGINT UNSIGNED NULL AFTER clickup_list_id,
    ADD CONSTRAINT projects_github_account_fk FOREIGN KEY (github_account_id) REFERENCES accounts(id) ON DELETE SET NULL,
    ADD CONSTRAINT projects_clickup_account_fk FOREIGN KEY (clickup_account_id) REFERENCES accounts(id) ON DELETE SET NULL`],
  // A project follows any number of ClickUp lists, folders and spaces: [{ kind, id, name }].
  [9, 'ALTER TABLE projects ADD COLUMN clickup_targets JSON NULL AFTER clickup_list_id'],
  [10, `UPDATE projects SET clickup_targets = JSON_ARRAY(JSON_OBJECT('kind', 'list', 'id', clickup_list_id))
    WHERE clickup_list_id IS NOT NULL AND clickup_list_id <> ''`],
  [11, 'ALTER TABLE projects DROP COLUMN clickup_list_id'],
  // Pull only what is assigned to the account reading the project (the default), or everything open.
  [12, 'ALTER TABLE projects ADD COLUMN assigned_only BOOLEAN NOT NULL DEFAULT TRUE AFTER clickup_account_id'],
  // A launch's settings: for a "pick" (a Finder dialog on the Mac), which kind of item and where to start.
  [13, 'ALTER TABLE launches ADD COLUMN options JSON NULL AFTER title'],
  // When a task was created at its source, and when work on it starts (ClickUp's start date, or 🛫 in notes).
  [14, `ALTER TABLE tasks
    ADD COLUMN start_date DATE NULL AFTER due_date,
    ADD COLUMN source_created_at DATETIME NULL AFTER start_date`],
  // Linear: access tokens last a day and are renewed with a refresh token, so accounts keep both and the expiry.
  [15, `ALTER TABLE accounts
    ADD COLUMN refresh_token_encrypted TEXT NULL AFTER token_encrypted,
    ADD COLUMN token_expires_at DATETIME NULL AFTER refresh_token_encrypted`],
  // A project follows any number of Linear teams and projects: [{ kind, id, name }], read with an optional pinned account.
  [16, `ALTER TABLE projects
    ADD COLUMN linear_targets JSON NULL AFTER clickup_account_id,
    ADD COLUMN linear_account_id BIGINT UNSIGNED NULL AFTER linear_targets,
    ADD CONSTRAINT projects_linear_account_fk FOREIGN KEY (linear_account_id) REFERENCES accounts(id) ON DELETE SET NULL`],
  // Subtasks: the parent's id at the source, its title (in case pm doesn't have the parent, say when it isn't assigned to
  // you), and parent_key, which matches the parent row's external_key so a join finds it whichever syncs first.
  [17, `ALTER TABLE tasks
    ADD COLUMN parent_external_id VARCHAR(255) NULL AFTER external_key,
    ADD COLUMN parent_title VARCHAR(1024) NULL AFTER parent_external_id,
    ADD COLUMN parent_key CHAR(64) NULL AFTER parent_title,
    ADD INDEX tasks_parent_key_idx (parent_key)`],
  // Whether an agent should push and open a pull request when it finishes: off unless a client turns it on, and a
  // project can follow its client (NULL) or say yes or no itself.
  [18, 'ALTER TABLE clients ADD COLUMN auto_pr BOOLEAN NOT NULL DEFAULT FALSE AFTER notes_folder'],
  [19, 'ALTER TABLE projects ADD COLUMN auto_pr BOOLEAN NULL AFTER base_branch'],
  // Planning and history: a day pm keeps for a task (planned_for), when it finished, and whether it left your list at
  // its source (vanished: closed, or no longer assigned to you); closes_key ties a pull request to the task it names.
  [20, `ALTER TABLE tasks
    ADD COLUMN planned_for DATE NULL AFTER due_date,
    ADD COLUMN completed_at DATETIME NULL AFTER source_created_at,
    ADD COLUMN vanished BOOLEAN NOT NULL DEFAULT FALSE AFTER completed_at,
    ADD COLUMN closes_key CHAR(64) NULL AFTER parent_key,
    ADD INDEX tasks_closes_key_idx (closes_key),
    ADD INDEX tasks_planned_for_idx (planned_for)`],
  // What changed at the sources between syncs (the "since you last looked" feed).
  [21, `CREATE TABLE IF NOT EXISTS task_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NULL,
    client_id BIGINT UNSIGNED NULL,
    project_id BIGINT UNSIGNED NULL,
    source VARCHAR(16) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    title VARCHAR(1024) NOT NULL,
    detail VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX task_events_created_idx (created_at),
    CONSTRAINT task_events_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // The T3 threads started for a task, as `pm agent` last saw them.
  [22, `CREATE TABLE IF NOT EXISTS task_threads (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    thread_id VARCHAR(64) NOT NULL,
    link VARCHAR(1024) NOT NULL,
    title VARCHAR(1024) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'idle',
    pending_requests INT NOT NULL DEFAULT 0,
    pr_url VARCHAR(1024) NULL,
    pr_state VARCHAR(16) NULL,
    checked_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE INDEX task_threads_unique (task_id, thread_id),
    CONSTRAINT task_threads_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Standing instructions that go into every agent prompt (a client's, then a project's), and the model a project's
  // threads use (T3 wants a provider instance id and a model slug together).
  [23, 'ALTER TABLE clients ADD COLUMN instructions TEXT NULL AFTER notes_folder'],
  [24, `ALTER TABLE projects
    ADD COLUMN instructions TEXT NULL AFTER base_branch,
    ADD COLUMN agent_provider VARCHAR(64) NULL AFTER instructions,
    ADD COLUMN agent_model VARCHAR(128) NULL AFTER agent_provider`],
  // A pm client tied to a client in Biz (the sibling app for time and invoices).
  [25, 'ALTER TABLE clients ADD COLUMN biz_client_id VARCHAR(32) NULL AFTER notes_folder, ADD UNIQUE INDEX clients_biz_unique (biz_client_id)'],
  // The OAuth client an account's tokens were issued to (Biz: pm registers once per address it is used from).
  [26, 'ALTER TABLE accounts ADD COLUMN oauth_client_id VARCHAR(64) NULL AFTER scopes'],
  // Planning. How long a task takes: your own estimate, else the one its source gives (ClickUp's time estimate).
  [27, 'ALTER TABLE tasks ADD COLUMN estimate_minutes INT NULL AFTER priority, ADD COLUMN source_estimate_minutes INT NULL AFTER estimate_minutes'],
  // The calendars of each connected Google account, and whether each counts as busy time.
  [28, `CREATE TABLE IF NOT EXISTS calendars (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    account_id BIGINT UNSIGNED NOT NULL,
    google_id VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    color VARCHAR(16) NULL,
    access_role VARCHAR(16) NOT NULL DEFAULT 'reader',
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    include_busy BOOLEAN NOT NULL DEFAULT TRUE,
    synced_at DATETIME NULL,
    UNIQUE INDEX calendars_unique (account_id, google_id),
    CONSTRAINT calendars_account_fk FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A proposed or locked agenda for a day or a week: its blocks (task, start, end, why, and the calendar event once
  // locked), what did not fit, and the request sent to Claude.
  [29, `CREATE TABLE IF NOT EXISTS plans (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kind VARCHAR(8) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'proposed',
    source VARCHAR(8) NOT NULL DEFAULT 'rules',
    summary TEXT NULL,
    note VARCHAR(500) NULL,
    instruction TEXT NULL,
    blocks JSON NULL,
    deferred JSON NULL,
    request JSON NULL,
    revision INT NOT NULL DEFAULT 1,
    locked_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX plans_dates_idx (start_date, kind)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Whether a plan is made of projects ("Client - project" blocks) or of single tasks. Plans made before this were tasks.
  [30, "ALTER TABLE plans ADD COLUMN plan_by VARCHAR(8) NOT NULL DEFAULT 'task' AFTER kind"],
  // Calendar events you told a plan to ignore (their keys), so their time counts as free when it is made.
  [31, "ALTER TABLE plans ADD COLUMN ignored_events JSON NULL AFTER deferred"],
  // ---- Accounts: who can sign in, and every way a person or an app proves it (same shapes as biz). ----
  [32, `CREATE TABLE IF NOT EXISTS users (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL DEFAULT '',
    encrypted_password VARCHAR(255) NOT NULL DEFAULT '',
    first_name VARCHAR(255) NOT NULL DEFAULT '',
    last_name VARCHAR(255) NOT NULL DEFAULT '',
    reset_password_token VARCHAR(255),
    reset_password_sent_at DATETIME,
    sign_in_count INT NOT NULL DEFAULT 0,
    current_sign_in_at DATETIME,
    last_sign_in_at DATETIME,
    current_sign_in_ip VARCHAR(255),
    last_sign_in_ip VARCHAR(255),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    encrypted_otp_secret VARCHAR(255),
    encrypted_otp_secret_iv VARCHAR(255),
    encrypted_otp_secret_salt VARCHAR(255),
    consumed_timestep INT,
    otp_required_for_login BOOLEAN,
    UNIQUE INDEX users_email_unique (email),
    UNIQUE INDEX users_reset_password_token_unique (reset_password_token)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [33, `CREATE TABLE IF NOT EXISTS user_sessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_agent VARCHAR(512) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME NULL,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME NULL,
    CONSTRAINT user_sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX user_sessions_token_hash_unique (token_hash),
    INDEX user_sessions_user_active_idx (user_id, revoked_at, expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Personal API keys. `scope` is `read` (GET only) or `read write`.
  [34, `CREATE TABLE IF NOT EXISTS api_keys (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    label VARCHAR(255) NOT NULL,
    key_value VARCHAR(255) NOT NULL,
    scope VARCHAR(255) NOT NULL DEFAULT 'read write',
    last_used_at DATETIME NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT api_keys_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX api_keys_key_value_unique (key_value),
    INDEX api_keys_user_idx (user_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [35, `CREATE TABLE IF NOT EXISTS passkeys (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    credential_id TEXT NOT NULL,
    credential_id_hash BINARY(32) NOT NULL,
    public_key BLOB NOT NULL,
    counter BIGINT UNSIGNED NOT NULL DEFAULT 0,
    transports JSON NULL,
    name VARCHAR(255) NOT NULL DEFAULT 'Passkey',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT passkeys_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX passkeys_credential_hash_unique (credential_id_hash),
    INDEX passkeys_user_idx (user_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [36, `CREATE TABLE IF NOT EXISTS webauthn_challenges (
    challenge_id CHAR(43) NOT NULL PRIMARY KEY,
    challenge VARCHAR(255) NOT NULL,
    purpose VARCHAR(32) NOT NULL,
    user_id INT NULL,
    expires_at DATETIME NOT NULL,
    INDEX webauthn_challenge_expiry_idx (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // OAuth for pm's own apps (the `pm` command and the Mac app). Clients register themselves (public clients, PKCE only); a
  // grant is one user's approval of one client with a set of scopes; tokens are stored only as SHA-256 digests.
  [37, `CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    client_name VARCHAR(255) NOT NULL,
    redirect_uris JSON NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [38, `CREATE TABLE IF NOT EXISTS oauth_grants (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    scope VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME NULL,
    revoked_at DATETIME NULL,
    CONSTRAINT oauth_grants_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT oauth_grants_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    INDEX oauth_grants_user_idx (user_id, revoked_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [39, `CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
    code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT NOT NULL,
    redirect_uri VARCHAR(2048) NOT NULL,
    code_challenge VARCHAR(128) NOT NULL,
    scope VARCHAR(255) NOT NULL,
    resource VARCHAR(2048) NULL,
    expires_at DATETIME NOT NULL,
    CONSTRAINT oauth_codes_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT oauth_codes_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [40, `CREATE TABLE IF NOT EXISTS oauth_tokens (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    grant_id BIGINT UNSIGNED NOT NULL,
    kind VARCHAR(8) NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    CONSTRAINT oauth_tokens_grant_fk FOREIGN KEY (grant_id) REFERENCES oauth_grants(id) ON DELETE CASCADE,
    INDEX oauth_tokens_grant_idx (grant_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Device authorization (RFC 8628): a program with no browser starts a request, you approve it on another device by typing
  // a short code, and the program collects its tokens by polling.
  [41, `CREATE TABLE IF NOT EXISTS oauth_device_codes (
    device_code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    user_code CHAR(9) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    scope VARCHAR(255) NOT NULL,
    status VARCHAR(8) NOT NULL DEFAULT 'pending',
    user_id INT NULL,
    granted_scope VARCHAR(255) NULL,
    expires_at DATETIME NOT NULL,
    last_polled_at DATETIME NULL,
    CONSTRAINT oauth_device_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    CONSTRAINT oauth_device_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX oauth_device_user_code_unique (user_code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  [42, 'ALTER TABLE clients ADD COLUMN linear_initiative JSON NULL AFTER biz_client_id'],
  [43, 'ALTER TABLE clients ADD COLUMN clickup_workspace JSON NULL AFTER linear_initiative'],
  // A task a source repeats on a schedule (a Linear issue made by a recurring template), and the template's name.
  [44, 'ALTER TABLE tasks ADD COLUMN recurring BOOLEAN NOT NULL DEFAULT FALSE AFTER parent_key, ADD COLUMN recurring_label VARCHAR(255) NULL AFTER recurring'],
  // Sync health: when a source last worked, how much of its API allowance was left, and how each project's read went.
  [45, `ALTER TABLE sync_runs ADD COLUMN last_ok_at DATETIME NULL, ADD COLUMN rate_remaining INT NULL, ADD COLUMN rate_limit INT NULL,
    ADD COLUMN rate_resets_at DATETIME NULL`],
  [46, `CREATE TABLE IF NOT EXISTS sync_scopes (
    scope VARCHAR(255) NOT NULL PRIMARY KEY,
    source VARCHAR(16) NOT NULL,
    project_id BIGINT UNSIGNED NULL,
    name VARCHAR(255) NULL,
    ok BOOLEAN NOT NULL DEFAULT TRUE,
    message TEXT NULL,
    item_count INT NOT NULL DEFAULT 0,
    attempted_at DATETIME NULL,
    last_ok_at DATETIME NULL,
    INDEX sync_scopes_source_idx (source)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Jira: a project follows Jira projects by key ([{ kind: 'project', id: 'WEB', name }]), read with an optional pinned account.
  [47, `ALTER TABLE projects
    ADD COLUMN jira_targets JSON NULL AFTER linear_account_id,
    ADD COLUMN jira_account_id BIGINT UNSIGNED NULL AFTER jira_targets,
    ADD CONSTRAINT projects_jira_account_fk FOREIGN KEY (jira_account_id) REFERENCES accounts(id) ON DELETE SET NULL`],
  // A pull request's standing, read at each sync and by webhooks: checks (passing, failing, pending), the review decision, whether it
  // merges cleanly, how many review threads are open, and its branch.
  [48, `ALTER TABLE tasks ADD COLUMN pr_checks VARCHAR(16) NULL, ADD COLUMN pr_review VARCHAR(24) NULL, ADD COLUMN pr_mergeable VARCHAR(16) NULL,
    ADD COLUMN pr_threads INT NULL, ADD COLUMN pr_head_ref VARCHAR(255) NULL`],
  // Notes (pm-notes.js), tied to a client, a project, a task or nothing; a task's note carries its project and client too.
  // `pm agent` keeps a copy in `~/.pm/notes/` at `path`. A deleted note stays as a tombstone so the agent knows to remove the
  // file too; `version` goes up with every save.
  [49, `CREATE TABLE IF NOT EXISTS pm_notes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id BIGINT UNSIGNED NULL,
    project_id BIGINT UNSIGNED NULL,
    task_id BIGINT UNSIGNED NULL,
    path VARCHAR(400) NOT NULL,
    content MEDIUMTEXT NOT NULL,
    hash CHAR(64) CHARACTER SET ascii NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 1,
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pm_notes_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
    CONSTRAINT pm_notes_project_fk FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
    CONSTRAINT pm_notes_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
    UNIQUE INDEX pm_notes_path_unique (path)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // What AI answered for a launch that asks it something (tasks from a note), for the page that is waiting on it.
  [50, 'ALTER TABLE launches ADD COLUMN output JSON NULL AFTER result_url'],
  // A project can have several repository folders on the Mac (a project that combines repos); the first is its default.
  [51, 'ALTER TABLE projects ADD COLUMN repos JSON NULL AFTER description'],
  [52, `UPDATE projects SET repos = JSON_ARRAY(repo_path) WHERE repo_path IS NOT NULL AND repo_path <> ''`],
  [53, 'ALTER TABLE projects DROP COLUMN repo_path'],
  // A project can follow several GitHub repositories (a project that combines repos); the first is its default.
  [54, 'ALTER TABLE projects ADD COLUMN github_repos JSON NULL AFTER github_account_id'],
  [55, `UPDATE projects SET github_repos = JSON_ARRAY(github_repo) WHERE github_repo IS NOT NULL AND github_repo <> ''`],
  [56, 'ALTER TABLE projects DROP COLUMN github_repo'],
  // The app a project's agents start in (T3, Claude Code or Codex); empty follows the account's choice in Settings.
  [57, 'ALTER TABLE projects ADD COLUMN agent_app VARCHAR(16) NULL AFTER agent_model'],
  // Who a plan was made for: it is planned and booked with that person's own planner settings. Empty for plans made before
  // this, or with the shared development token.
  [58, 'ALTER TABLE plans ADD COLUMN user_id INT NULL AFTER id, ADD INDEX plans_user_idx (user_id, start_date)'],
  // Whether an account works: switched off by hand (disabled_at), and what the last test of its token found
  // (status: unknown, ok or needs_reconnect, with the provider's reason). Accounts that exist are assumed to be working.
  [59, `ALTER TABLE accounts
    ADD COLUMN disabled_at DATETIME NULL AFTER token_expires_at,
    ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'unknown' AFTER disabled_at,
    ADD COLUMN status_message VARCHAR(500) NULL AFTER status,
    ADD COLUMN checked_at DATETIME NULL AFTER status_message`],
  // parent_key and closes_key are compared with external_key (ascii_bin) in every task query. In the default collation MySQL
  // cannot use external_key's index for those joins and reads the whole table for each task it shows, so a list got slower
  // with every task pm holds (about twice as slow at 10,000 tasks, and the search results five times).
  [60, `ALTER TABLE tasks
    MODIFY parent_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    MODIFY closes_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL`],
  // Notifications (SDC-81). What is worth telling someone, decided once here: `dedupe_key` stops the same thing being recorded
  // twice, `user_id` makes one for a single person (their digest), and `silent` ones are kept only so they are not announced later
  // (what already existed when a kind of notification was first looked for).
  [61, `CREATE TABLE IF NOT EXISTS notifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kind VARCHAR(24) NOT NULL,
    dedupe_key VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin NULL,
    user_id INT NULL,
    title VARCHAR(255) NOT NULL,
    body TEXT NULL,
    url VARCHAR(1024) NULL,
    task_id BIGINT UNSIGNED NULL,
    client_id BIGINT UNSIGNED NULL,
    project_id BIGINT UNSIGNED NULL,
    silent BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE INDEX notifications_dedupe_unique (dedupe_key),
    INDEX notifications_created_idx (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Each person's choices (channel, event types, digest, quiet hours) and where each channel has got to: a cursor is the last
  // notification id handled, so nothing is sent twice and a person who turns a channel on is not sent the past.
  [62, `CREATE TABLE IF NOT EXISTS notification_settings (
    user_id INT NOT NULL PRIMARY KEY,
    settings JSON NOT NULL,
    seen_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
    email_cursor BIGINT UNSIGNED NOT NULL DEFAULT 0,
    push_cursor BIGINT UNSIGNED NOT NULL DEFAULT 0,
    local_cursor BIGINT UNSIGNED NOT NULL DEFAULT 0,
    last_digest_on DATE NULL,
    delivery_error VARCHAR(500) NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT notification_settings_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // iPhones and iPads that can be sent a push (APNs): the token the device gave the app, and which APNs it belongs to.
  [63, `CREATE TABLE IF NOT EXISTS push_devices (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    platform VARCHAR(8) NOT NULL DEFAULT 'ios',
    token VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    environment VARCHAR(12) NOT NULL DEFAULT 'production',
    label VARCHAR(100) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at DATETIME NULL,
    CONSTRAINT push_devices_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX push_devices_token_unique (token),
    INDEX push_devices_user_idx (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A digest keeps its sections (each with the pm page every item is about), so its email can link to each task.
  [64, 'ALTER TABLE notifications ADD COLUMN data JSON NULL AFTER url'],
  // The open tasks a source says must be done first, as [{ id, title }] (a Linear issue's "blocked by" relations).
  [65, 'ALTER TABLE tasks ADD COLUMN blocked_by JSON NULL AFTER recurring_label'],
  // A task someone else put on your list: who (null when the source does not say), when, and when you said you had seen it.
  [66, 'ALTER TABLE tasks ADD COLUMN assigned_by VARCHAR(255) NULL AFTER blocked_by, ADD COLUMN assigned_at DATETIME NULL AFTER assigned_by, ADD COLUMN assigned_ack_at DATETIME NULL AFTER assigned_at'],
  // "In review" and "Waiting": pm's own mark on a task (hold), the source status it was marked with (so a change at the source clears it),
  // who it waits on, since when, and the day to follow up.
  [67, "ALTER TABLE tasks ADD COLUMN hold VARCHAR(16) NULL AFTER assigned_ack_at, ADD COLUMN hold_status VARCHAR(64) NULL AFTER hold, ADD COLUMN hold_note VARCHAR(255) NULL AFTER hold_status, ADD COLUMN hold_since DATETIME NULL AFTER hold_note, ADD COLUMN follow_up_on DATE NULL AFTER hold_since"],
  // A client's rhythm: the weekdays (and halves of the day) its work is planned on, [{ day, part? }].
  [68, 'ALTER TABLE clients ADD COLUMN rhythm JSON NULL AFTER auto_pr'],
  // A client's retainer: hours a period (weekly, monthly or quarterly), read against the time logged for it in Biz.
  [69, "ALTER TABLE clients ADD COLUMN retainer_hours DECIMAL(7,2) NULL AFTER rhythm, ADD COLUMN retainer_period VARCHAR(12) NOT NULL DEFAULT 'monthly' AFTER retainer_hours"],
  // What agents used, per day, model and branch, as `pm agent` read it from the logs on the Mac (tokens, and an estimated cost where the model has a price).
  [70, `CREATE TABLE IF NOT EXISTS agent_usage (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    host VARCHAR(64) NOT NULL,
    provider VARCHAR(16) NOT NULL,
    day DATE NOT NULL,
    model VARCHAR(128) NOT NULL,
    branch VARCHAR(255) NOT NULL DEFAULT '',
    input_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    output_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    cache_read_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    cache_creation_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    messages INT UNSIGNED NOT NULL DEFAULT 0,
    sessions INT UNSIGNED NOT NULL DEFAULT 0,
    cost_usd DECIMAL(12,6) NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE INDEX agent_usage_unique (host, provider, day, model, branch),
    INDEX agent_usage_day_idx (day)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // The legacy notes system (a notes folder per client, a notes document or folder per project, read from a folder this server could
  // see or that `pm agent` pushed) is gone: notes are written in pm (pm_notes). Its columns, its sync and its settings go with it.
  [71, 'ALTER TABLE clients DROP COLUMN notes_folder'],
  [72, 'ALTER TABLE projects DROP COLUMN notes_file'],
  [73, "DELETE FROM sync_runs WHERE source = 'markdown'"],
  [74, "DELETE FROM settings WHERE name IN ('notes_app', 'notes_root_host')"],
  // Planning ahead on a schedule: a plan says it was made automatically (origin 'auto'), and what it had weighed (the ids of the
  // candidates), so a later automatic run adds only what is new since, instead of putting back what you took out by hand.
  [75, "ALTER TABLE plans ADD COLUMN origin VARCHAR(8) NULL AFTER plan_by, ADD COLUMN considered JSON NULL AFTER deferred"],
  // Each automatic run, once per person, kind and day it ran (the unique key is the claim, so two servers do not both plan). `pending`
  // holds a run whose plan is waiting for the AI: the person is told when it settles.
  [76, `CREATE TABLE IF NOT EXISTS auto_plan_runs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    kind VARCHAR(8) NOT NULL,
    run_day DATE NOT NULL,
    plan_id BIGINT UNSIGNED NULL,
    outcome VARCHAR(12) NULL,
    pending BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT auto_plan_runs_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX auto_plan_runs_unique (user_id, kind, run_day)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Pictures pasted or dropped into a note or a description (images.js): the compressed bytes, found by a random token that is
  // also the address, so the picture shows wherever the Markdown does (the web, the apps, the Mac copy of a note). Only the local
  // stack and the tests keep them here; the cloud keeps them in the CDN bucket.
  [77, `CREATE TABLE IF NOT EXISTS images (
    token CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    content_type VARCHAR(32) NOT NULL,
    bytes INT UNSIGNED NOT NULL,
    data MEDIUMBLOB NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Bitbucket: a project follows Bitbucket repositories (a list of "workspace/repo"), read with an optional pinned account.
  [78, `ALTER TABLE projects
    ADD COLUMN bitbucket_repos JSON NULL AFTER jira_account_id,
    ADD COLUMN bitbucket_account_id BIGINT UNSIGNED NULL AFTER bitbucket_repos,
    ADD CONSTRAINT projects_bitbucket_account_fk FOREIGN KEY (bitbucket_account_id) REFERENCES accounts(id) ON DELETE SET NULL`],
  // Merge when the work is done: a per-project choice (off unless turned on), and per-task choices (NULL follows the project)
  // for the pull request and merge boxes of the New Task form.
  [79, 'ALTER TABLE projects ADD COLUMN auto_merge BOOLEAN NOT NULL DEFAULT FALSE AFTER auto_pr'],
  [80, 'ALTER TABLE tasks ADD COLUMN open_pr_override BOOLEAN NULL, ADD COLUMN auto_merge_override BOOLEAN NULL'],
  // Move a task to In Review once its pull request is merged (a per-project choice, off unless turned on; only for a task that merges when done).
  [81, 'ALTER TABLE projects ADD COLUMN review_on_merge BOOLEAN NOT NULL DEFAULT FALSE AFTER auto_merge'],
  // Screenshots an agent sent in a thread: [{ url, alt }], pictures `pm agent` read from the thread's messages and kept (images.js).
  [82, 'ALTER TABLE task_threads ADD COLUMN images JSON NULL AFTER pr_state'],
  // Who opened a task at its source, and its comment activity there (SDC-160): how many comments, when and by whom the last one was
  // written, and whether that was you (so a reply from the client is told from your own note).
  [83, `ALTER TABLE tasks ADD COLUMN author VARCHAR(255) NULL AFTER assignees, ADD COLUMN comment_count INT NULL AFTER source_updated_at,
    ADD COLUMN last_comment_at DATETIME NULL AFTER comment_count, ADD COLUMN last_comment_by VARCHAR(255) NULL AFTER last_comment_at,
    ADD COLUMN last_comment_mine BOOLEAN NULL AFTER last_comment_by`],
  // Since when a thread has been in its status (T3's last update), and what lies behind it: a command the agent started that is still
  // running ('process', so the thread counts as working) or a question it ended its turn with ('question', while idle).
  [84, 'ALTER TABLE task_threads ADD COLUMN status_since DATETIME NULL AFTER images, ADD COLUMN reason VARCHAR(16) NULL AFTER status_since'],
  // A thread connected to a task by hand (an existing agent thread, by its T3 id or link) rather than started by pm. pm watches it like
  // the ones it started, until it is done; it can be disconnected again.
  [85, 'ALTER TABLE task_threads ADD COLUMN manual TINYINT(1) NOT NULL DEFAULT 0 AFTER reason'],
  // A snooze is a waiting mark that is nobody's reply to wait for: pm's own, set aside until its follow-up day (SDC-196).
  [86, 'ALTER TABLE tasks ADD COLUMN snoozed TINYINT(1) NOT NULL DEFAULT 0 AFTER follow_up_on'],
  // How far along a task is by its sub-issues, checklist items or subtasks, as its source counts them (SDC-196).
  [87, 'ALTER TABLE tasks ADD COLUMN children_done INT NULL AFTER blocked_by, ADD COLUMN children_total INT NULL AFTER children_done'],
  // A client has a status like a project: active, paused or done (SDC-205). Done is what archived was (hidden everywhere), so those clients become done.
  [88, "ALTER TABLE clients ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'active' AFTER name, ADD INDEX clients_status_idx (status)"],
  [89, "UPDATE clients SET status = 'done' WHERE archived = TRUE"],
  [90, 'ALTER TABLE clients DROP COLUMN archived'],
  // A thread T3 spawned off one pm follows (a fork, or a thread an agent started from it, SDC-209): the thread it came from. pm follows it for
  // the same task, so its state and pull requests show there.
  [91, 'ALTER TABLE task_threads ADD COLUMN parent_thread_id VARCHAR(64) NULL AFTER manual'],
  // The app a project's research agents run in (Claude so far); empty follows the account's choice in Settings. Coding agents have agent_app.
  [92, 'ALTER TABLE projects ADD COLUMN research_app VARCHAR(16) NULL AFTER agent_app'],
  // A project's timeline (SDC-231): an optional target date, and dated marks on it. A mark is pm's own milestone (source 'pm', set in the
  // project's settings) or one a source reports (a GitHub milestone, a Linear cycle's end or project target date), written again on each
  // read of its scope; kind is 'milestone' or, from a source, 'target'.
  [93, 'ALTER TABLE projects ADD COLUMN target_date DATE NULL AFTER description'],
  [94, `CREATE TABLE IF NOT EXISTS project_milestones (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT UNSIGNED NOT NULL,
    source VARCHAR(16) NOT NULL DEFAULT 'pm',
    scope VARCHAR(255) NULL,
    kind VARCHAR(16) NOT NULL DEFAULT 'milestone',
    name VARCHAR(255) NOT NULL,
    due_date DATE NOT NULL,
    url VARCHAR(1024) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX project_milestones_project_idx (project_id, due_date),
    INDEX project_milestones_scope_idx (source, scope),
    CONSTRAINT project_milestones_project_fk FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Every pull request a thread opened (SDC-237), [{ url, state }] newest first: follow-up questions in a thread that already made and merged
  // one make more. `pr_url` stays the one T3 links to the thread.
  [95, 'ALTER TABLE task_threads ADD COLUMN pulls JSON NULL AFTER pr_state'],
  // Meeting follow-through (the Workflows): a meeting note waits for its follow-up (`pending`) until the person has gone through its action
  // items (`done`) or chosen not to (`skipped`). A table of its own, so a note's version and the Mac copy of it are not touched. pm makes no
  // tasks from a note by itself: `tasks_created` only counts what the person ticked.
  [96, `CREATE TABLE IF NOT EXISTS meeting_followups (
    note_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    status ENUM('pending', 'done', 'skipped') NOT NULL DEFAULT 'pending',
    tasks_created INT UNSIGNED NOT NULL DEFAULT 0,
    recap_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    done_at DATETIME NULL,
    CONSTRAINT meeting_followups_note_fk FOREIGN KEY (note_id) REFERENCES pm_notes(id) ON DELETE CASCADE,
    INDEX meeting_followups_status_idx (status, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // Hand off / pause a client (the Workflows): one row per time a client was handed over or paused, with what was decided about each open task
  // (`decisions`: task, action, the day it was set aside until, and what it was before), so resuming puts back exactly what this pause changed.
  [97, `CREATE TABLE IF NOT EXISTS client_pauses (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id BIGINT UNSIGNED NOT NULL,
    kind ENUM('away', 'handoff', 'pause') NOT NULL DEFAULT 'pause',
    starts_on DATE NOT NULL,
    ends_on DATE NULL,
    handed_to VARCHAR(120) NULL,
    note_id BIGINT UNSIGNED NULL,
    status ENUM('open', 'resumed') NOT NULL DEFAULT 'open',
    decisions JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resumed_at DATETIME NULL,
    CONSTRAINT client_pauses_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    CONSTRAINT client_pauses_note_fk FOREIGN KEY (note_id) REFERENCES pm_notes(id) ON DELETE SET NULL,
    INDEX client_pauses_status_idx (status, client_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // When pm first saw a thread's pull request merged (the Wrap up workflow lists merged work from the last 30 days). Threads that were
  // already merged before this existed are dated 2000-01-01 (see 102), so they are not listed.
  [98, 'ALTER TABLE task_threads ADD COLUMN merged_at DATETIME NULL AFTER pulls'],
  [99, "UPDATE task_threads SET merged_at = '2000-01-01 00:00:00' WHERE merged_at IS NULL AND (LOWER(COALESCE(pr_state, '')) = 'merged' OR JSON_SEARCH(pulls, 'one', 'merged', NULL, '$[*].state') IS NOT NULL)"],
  // What was said when a merged task was wrapped up (the Wrap up workflow): the outcome note, the line for the client and where it went.
  // One row per task; `skipped` takes a task off the list without a note.
  [100, `CREATE TABLE IF NOT EXISTS task_wrapups (
    task_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    status VARCHAR(8) NOT NULL DEFAULT 'done',
    outcome_note TEXT NULL,
    client_update VARCHAR(500) NULL,
    client_note_id BIGINT UNSIGNED NULL,
    pr_urls JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT task_wrapups_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A project can finish a task when its pull request merges (off unless turned on), as `review_on_merge` moves it to In Review.
  [101, 'ALTER TABLE projects ADD COLUMN finish_on_merge BOOLEAN NOT NULL DEFAULT FALSE AFTER review_on_merge'],
  // 99 dated the threads that had merged before by their last check, which every report refreshes, so all of them looked newly merged and
  // flooded Needs Me. Date them long ago instead: only a pull request seen merging from now on is listed.
  [102, "UPDATE task_threads SET merged_at = '2000-01-01 00:00:00' WHERE merged_at IS NOT NULL"],
  // A thread `pm agent` found on its own, by a branch that names the task (it started outside pm), is `adopted`: it is connected like one added by hand
  // and can be disconnected the same way, and a thread that was disconnected is remembered in `thread_dismissed` so it is not found again.
  // `work_dirty` and `work_unpushed` are what the agent saw in the thread's own worktree when it last looked: files not committed and commits on no
  // remote branch (NULL while it has not looked, or the thread is working).
  [103, 'ALTER TABLE task_threads ADD COLUMN adopted TINYINT(1) NOT NULL DEFAULT 0 AFTER manual, ADD COLUMN work_dirty SMALLINT UNSIGNED NULL AFTER adopted, ADD COLUMN work_unpushed SMALLINT UNSIGNED NULL AFTER work_dirty'],
  [104, `CREATE TABLE IF NOT EXISTS thread_dismissed (
    thread_id VARCHAR(64) NOT NULL PRIMARY KEY,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A task made from, or connected to, an email (SDC-255): the Gmail conversation (the Google account in pm and its thread id), what to show of it
  // (subject and sender, never the text) and who was on it (`people`, lowercase addresses without yours), so the next email from the same person or
  // domain can suggest the client of the tasks it led to.
  [105, `CREATE TABLE IF NOT EXISTS task_emails (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    account_id BIGINT UNSIGNED NOT NULL,
    thread_id VARCHAR(64) NOT NULL,
    subject VARCHAR(500) NOT NULL DEFAULT '',
    from_name VARCHAR(255) NULL,
    from_email VARCHAR(255) NULL,
    people JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY task_emails_unique (task_id, account_id, thread_id),
    INDEX task_emails_thread_idx (account_id, thread_id),
    CONSTRAINT task_emails_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // A snooze can come back at a time of day, not only on a day (SDC-255): `snoozed_until` is that moment (UTC), with `follow_up_on` still its day. A snooze
  // without it (made before this, or for a whole day) comes back when its day starts.
  [106, 'ALTER TABLE tasks ADD COLUMN snoozed_until DATETIME NULL AFTER snoozed'],
  // What a run of the AI's research or design work has done so far, line by line ([{ at, text }], the latest 40), which `pm agent` sends while it runs (SDC-286).
  [107, 'ALTER TABLE launches ADD COLUMN progress JSON NULL AFTER output'],
  // Links to other sites an agent gave in a thread's last reply, [{ url, title }]: artifacts of the task, beside its screenshots (SDC-287).
  [108, 'ALTER TABLE task_threads ADD COLUMN links JSON NULL AFTER images'],
  // AI review (ai-review.js): a project turns it on (off unless turned on) and may name the provider and model that review; a task can
  // choose for itself (NULL follows the project). Each review is of one commit of a pull request.
  [109, `ALTER TABLE projects ADD COLUMN ai_review BOOLEAN NOT NULL DEFAULT FALSE AFTER finish_on_merge,
    ADD COLUMN review_provider VARCHAR(64) NULL AFTER ai_review, ADD COLUMN review_model VARCHAR(64) NULL AFTER review_provider`],
  [110, 'ALTER TABLE tasks ADD COLUMN ai_review_override BOOLEAN NULL AFTER auto_merge_override'],
  [111, `CREATE TABLE IF NOT EXISTS reviews (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`]
];

// A lock keeps two starting API containers (a blue/green rollout) from running the same migration at once.
export async function initializeSchema(pool = getPool()) {
  const connection = await pool.getConnection();
  try {
    const [[lock]] = await connection.query("SELECT GET_LOCK('pm_schema_migrations', 120) AS locked");
    if (Number(lock.locked) !== 1) throw new Error('Could not take the schema migration lock');
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INT NOT NULL PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);
    const [rows] = await connection.query('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((row) => Number(row.version)));
    for (const [version, statement] of [...migrations, ...nativeMigrations]) {
      if (applied.has(version)) continue;
      await connection.query(statement);
      await connection.query('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
    }
    await connection.query("SELECT RELEASE_LOCK('pm_schema_migrations')");
  } finally {
    connection.release();
  }
}
