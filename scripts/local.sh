#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"

usage() {
	cat <<'EOF'
Usage: npm run local -- <command> [arguments]

Commands:
  setup                Install the mkcert CA, generate certs, add the /etc/hosts entries
  start                Start the local stack
  restart              Rebuild images and restart the local stack
  stop                 Stop the local stack (keeps volumes)
  build                Build local images without starting
  urls                 Print the local URLs
  ps                   Show container status
  logs [service]       Tail logs (all services by default)
  test                 Run the API test suite inside the container
  sync                 Refresh every source (markdown, GitHub, ClickUp) now
  sh <service> [cmd]   Open a shell (or run a command) in a service container
  mysql [arguments]    Open the MySQL client against the local database
  reset                Recreate the stack and wipe volumes
  backup               Dump the database to ~/.pm/backups (keeps the newest 14; PM_BACKUP_KEEP changes that)
  backups              List the backups
  restore <file> --yes Replace the database with a backup (stop pm agent first; this overwrites everything)
  demo reset           Start the demo data again (fresh dates; the demo database only, never your real one)
  backup-schedule      Back up every night at 2:30 (a launchd job; backup-unschedule removes it)
EOF
}

if [[ "$#" -eq 0 || "$1" == "-h" || "$1" == "--help" ]]; then
	usage
	[[ "$#" -gt 0 ]] && exit 0
	exit 2
fi

command_name="$1"
shift

# .env, then the tokens pm can find on its own, so a fresh checkout works without copying secrets around. Nothing here
# is written to disk: the values only reach the containers' environment.
load_local_env() {
	if [[ -f "$REPO_ROOT/.env" ]]; then
		set -a
		# shellcheck disable=SC1091
		source "$REPO_ROOT/.env"
		set +a
	fi
	# Demo data (made-up clients and tasks, no real accounts, in a database of its own) is what the local stack runs, unless .env says
	# DEMO_DATA=0, which is your real database and accounts as before. The real database is never touched by the demo (api/src/demo-data.js).
	if [[ "${DEMO_DATA:-1}" == "0" ]]; then
		export DEMO_DATA=0 PM_DATABASE=pm_db_development
	else
		export DEMO_DATA=1 PM_DATABASE=pm_db_demo
	fi
}

# In demo mode no account of yours reaches the API: every token and OAuth client is left empty (and the API refuses requests to the
# sources anyway). Called after load_tokens, which would otherwise fill some in.
demo_environment() {
	[[ "$DEMO_DATA" == "1" ]] || return 0
	local name
	for name in GITHUB_TOKEN GITHUB_REPOSITORY CLICKUP_API_TOKEN CLICKUP_TEAM_ID GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET CLICKUP_CLIENT_ID \
		CLICKUP_CLIENT_SECRET LINEAR_CLIENT_ID LINEAR_CLIENT_SECRET LINEAR_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_REDIRECT_URI \
		BIZ_LIVE_WEB_URL BIZ_LIVE_API_URL BIZ_WEB_URL BIZ_INTERNAL_URL DISPATCH_WEB_URL APNS_KEY APNS_KEY_ID APNS_TEAM_ID APNS_TOPIC PM_WEB_URLS; do
		export "$name="
	done
}

# The tokens and the encryption key the API container starts with. Only commands that create containers (start, restart,
# reset) need them: everything else runs in containers that already have them. This is the step that may ask
# 1Password for the ClickUp token (see CLICKUP_FROM_1PASSWORD in .env.sample).
load_tokens() {
	if [[ -z "${GITHUB_TOKEN:-}" ]] && command -v gh >/dev/null 2>&1; then
		GITHUB_TOKEN="$(gh auth token 2>/dev/null || true)"
	fi
	export GITHUB_TOKEN="${GITHUB_TOKEN:-}"

	local clickup_env="${CLICKUP_CONFIG:-$HOME/.config/clickup/env}"
	if [[ -z "${CLICKUP_API_TOKEN:-}" && -f "$clickup_env" ]]; then
		# shellcheck disable=SC1090
		CLICKUP_API_TOKEN="$(set +u; source "$clickup_env"
			if [[ -n "${CLICKUP_API_TOKEN:-}" ]]; then printf %s "$CLICKUP_API_TOKEN"
			elif [[ "${CLICKUP_FROM_1PASSWORD:-1}" != "0" && -n "${CLICKUP_OP_REF:-}" ]] && command -v op >/dev/null 2>&1; then
				op read ${CLICKUP_OP_ACCOUNT:+--account "$CLICKUP_OP_ACCOUNT"} "$CLICKUP_OP_REF" 2>/dev/null || true
			fi)"
		if [[ -z "${CLICKUP_TEAM_ID:-}" ]]; then
			CLICKUP_TEAM_ID="$(set +u; source "$clickup_env"; printf %s "${CLICKUP_TEAM_ID:-}")"
		fi
	fi
	export CLICKUP_API_TOKEN="${CLICKUP_API_TOKEN:-}" CLICKUP_TEAM_ID="${CLICKUP_TEAM_ID:-}"

	# The key that encrypts connected accounts' tokens in the database. It lives in the macOS Keychain (made on first
	# start), so neither it nor the tokens sit in a file. Setting TOKEN_ENCRYPTION_KEY in .env overrides it.
	if [[ -z "${TOKEN_ENCRYPTION_KEY:-}" ]] && command -v security >/dev/null 2>&1; then
		TOKEN_ENCRYPTION_KEY="$(security find-generic-password -a "$USER" -s pm-token-encryption-key -w 2>/dev/null || true)"
		if [[ -z "$TOKEN_ENCRYPTION_KEY" ]]; then
			TOKEN_ENCRYPTION_KEY="$(openssl rand -hex 32)"
			security add-generic-password -a "$USER" -s pm-token-encryption-key -l 'pm token encryption key' -w "$TOKEN_ENCRYPTION_KEY" >/dev/null
		fi
	fi
	export TOKEN_ENCRYPTION_KEY="${TOKEN_ENCRYPTION_KEY:-}"
	[[ -n "$TOKEN_ENCRYPTION_KEY" ]] || printf 'Note: no TOKEN_ENCRYPTION_KEY, so accounts cannot be connected.\n' >&2

}

print_urls() (
	set -a
	# shellcheck disable=SC1091
	source "$REPO_ROOT/build.env"
	# shellcheck disable=SC1091
	[[ -f "$REPO_ROOT/.env" ]] && source "$REPO_ROOT/.env"
	set +a
	local web="https://${APP_DOMAIN}:${HTTPS_PORT}" api="https://${API_DOMAIN}:${HTTPS_PORT}"
	printf '\nLocal URLs\n'
	printf '  %-12s %s\n' 'Web' "$web" 'API' "$api/v1" 'AdminNeo' 'http://127.0.0.1:9182' 'Mailpit' 'http://127.0.0.1:18126'
	printf '\nDirect, without the TLS proxy\n'
	printf '  %-12s %s\n' 'Web' 'http://127.0.0.1:9102' 'API' 'http://127.0.0.1:9101/v1' \
		'MySQL' 'mysql://pm:pm@127.0.0.1:9532/pm_db_development'
	if [[ "${DEMO_DATA:-1}" == "1" ]]; then
		printf '\nDemo data: made-up clients and tasks and no real accounts (npm run local -- demo reset starts it again; DEMO_DATA=0 in .env is your real database).\n'
	fi
	if [[ -n "${SEED_USER_EMAIL:-}" ]]; then
		printf '\nSign in at http://localhost:9102 as %s with %s.\n' "$SEED_USER_EMAIL" "${SEED_USER_PASSWORD:-example123}"
	else
		printf '\nNo one can sign in yet: set SEED_USER_EMAIL in .env (see .env.sample), then npm run restart.\n'
	fi
	printf '\n'
)

compose_local() {
	docker compose --env-file "$REPO_ROOT/build.env" -f "$REPO_ROOT/docker-compose.local.yml" "$@"
}

# Backups live outside the Docker volume, so `reset` or a lost volume cannot take them along. They hold your projects,
# pins and settings, and the connected accounts' tokens in their encrypted form (the key is in the macOS Keychain).
backup_dir() {
	local dir="${PM_HOME:-$HOME/.pm}/backups"
	mkdir -p "$dir"
	chmod 700 "${PM_HOME:-$HOME/.pm}" "$dir" 2>/dev/null || true
	printf '%s' "$dir"
}

take_backup() {
	local dir file keep
	dir="$(backup_dir)"
	file="$dir/pm-$(date +%Y%m%d-%H%M%S).sql.gz"
	keep="${PM_BACKUP_KEEP:-14}"
	docker exec pm-db mysqldump -upm -ppm --single-transaction --routines --triggers pm_db_development 2>/dev/null | gzip >"$file"
	# A dump that is only gzip's header means mysqldump failed: say so instead of keeping an empty backup.
	if [[ "$(gzip -dc "$file" | grep -c 'CREATE TABLE')" -lt 1 ]]; then
		rm -f "$file"
		printf 'Backup failed: the dump had no tables. Is pm-db running?\n' >&2
		return 1
	fi
	chmod 600 "$file"
	# shellcheck disable=SC2012
	ls -1t "$dir"/pm-*.sql.gz | tail -n +"$((keep + 1))" | while read -r old; do rm -f "$old"; done
	printf 'Backed up to %s (%s)\n' "$file" "$(du -h "$file" | cut -f1 | tr -d ' ')"
}

# The demo database lives beside the real one in the same MySQL server (the volume is shared, the data is not). Made when it is missing.
ensure_demo_database() {
	[[ "$DEMO_DATA" == "1" ]] || return 0
	compose_local up -d db >/dev/null
	local waited=0
	until [[ "$(docker inspect --format '{{.State.Health.Status}}' pm-db 2>/dev/null)" == "healthy" ]]; do
		sleep 2
		waited=$((waited + 2))
		[[ "$waited" -lt 120 ]] || { printf 'pm-db did not become healthy.\n' >&2; return 1; }
	done
	docker exec pm-db mysql -uroot -plocal-root-only -e "CREATE DATABASE IF NOT EXISTS pm_db_demo; GRANT ALL ON pm_db_demo.* TO 'pm'@'%'; FLUSH PRIVILEGES;" 2>/dev/null
}

backup_plist="$HOME/Library/LaunchAgents/com.seferdesign.pm-backup.plist"

case "$command_name" in
	backup)
		take_backup
		;;
	backups)
		ls -lht "$(backup_dir)" | tail -n +2
		;;
	restore)
		file="${1:-}"
		[[ -f "$file" ]] || { printf 'Usage: npm run local -- restore <backup file> --yes\n' >&2; exit 2; }
		[[ "${2:-}" == "--yes" ]] || { printf 'This replaces the whole database with %s.\nRun again with --yes to do it.\n' "$file" >&2; exit 2; }
		take_backup
		gzip -dc "$file" | docker exec -i pm-db mysql -upm -ppm pm_db_development
		printf 'Restored %s. Restart the API to pick it up: docker restart pm-api\n' "$file"
		;;
	backup-schedule)
		mkdir -p "$(dirname "$backup_plist")"
		cat >"$backup_plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.seferdesign.pm-backup</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$REPO_ROOT/scripts/local.sh</string><string>backup</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>30</integer></dict>
  <key>StandardOutPath</key><string>$(backup_dir)/backup.log</string>
  <key>StandardErrorPath</key><string>$(backup_dir)/backup.log</string>
</dict></plist>
PLIST
		launchctl bootout "gui/$(id -u)/com.seferdesign.pm-backup" 2>/dev/null || true
		launchctl bootstrap "gui/$(id -u)" "$backup_plist"
		printf 'pm backs up every night at 2:30 (log: %s/backup.log). Remove it with: npm run local -- backup-unschedule\n' "$(backup_dir)"
		;;
	backup-unschedule)
		launchctl bootout "gui/$(id -u)/com.seferdesign.pm-backup" 2>/dev/null || true
		rm -f "$backup_plist"
		printf 'Nightly backup removed.\n'
		;;
	setup)
		set -a
		# shellcheck disable=SC1091
		source "$REPO_ROOT/build.env"
		set +a
		exec bash "$REPO_ROOT/docker/setup-local-ssl.sh" "$@"
		;;
	start)
		load_local_env
		load_tokens
		demo_environment
		ensure_demo_database
		compose_local up -d --pull missing
		print_urls
		;;
	urls)
		print_urls
		;;
	restart)
		load_local_env
		load_tokens
		demo_environment
		ensure_demo_database
		compose_local up -d --build --remove-orphans
		compose_local restart nginx
		print_urls
		;;
	stop)
		load_local_env
		compose_local down --remove-orphans
		;;
	build)
		load_local_env
		compose_local build "$@"
		;;
	ps)
		compose_local ps
		;;
	logs)
		compose_local logs -f "$@"
		;;
	test)
		load_local_env
		compose_local exec api npm test --workspace @seferpm/api
		;;
	sync)
		load_local_env
		compose_local exec api npm run sync --workspace @seferpm/api
		;;
	sh)
		load_local_env
		service_name="${1:-api}"
		shift || true
		if [[ "$#" -eq 0 ]]; then
			compose_local exec "$service_name" bash
		else
			compose_local exec "$service_name" "$@"
		fi
		;;
	mysql)
		load_local_env
		compose_local exec db mysql -upm -ppm "$PM_DATABASE" "$@"
		;;
	reset)
		load_local_env
		load_tokens
		compose_local down -v --remove-orphans
		demo_environment
		ensure_demo_database
		compose_local up -d --build --pull missing
		print_urls
		;;
	demo)
		load_local_env
		[[ "${1:-}" == "reset" ]] || { printf 'Usage: npm run local -- demo reset\n' >&2; exit 2; }
		[[ "$DEMO_DATA" == "1" ]] || { printf 'DEMO_DATA=0 in .env: this stack runs your real database, which is not touched here.\n' >&2; exit 2; }
		load_tokens
		demo_environment
		ensure_demo_database
		docker exec pm-db mysql -uroot -plocal-root-only -e "DROP DATABASE pm_db_demo; CREATE DATABASE pm_db_demo; GRANT ALL ON pm_db_demo.* TO 'pm'@'%'; FLUSH PRIVILEGES;" 2>/dev/null
		compose_local up -d --force-recreate api
		printf 'The demo data starts again (refreshed dates) when the API is up.\n'
		;;
	*)
		printf 'Unknown local command: %s\n\n' "$command_name" >&2
		usage >&2
		exit 2
		;;
esac
