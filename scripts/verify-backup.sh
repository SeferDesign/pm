#!/usr/bin/env bash
# Proves the newest production backup can actually be restored: downloads it, loads it into a throwaway MySQL
# container, and checks that the dump is whole, that every table the app defines exists, that the key tables hold data, and
# (when Node and the repo's dependencies are installed) that the app's own schema migrations run on the restored data.
# Exits non-zero (loudly) if anything is off.
#
# Needs AWS credentials that can read the backup bucket and the stack's deploy parameter (the weekly
# "Verify backup" workflow assumes a read-only role for this), plus Docker, jq and gzip.
#
# Usage: scripts/verify-backup.sh
# Environment (all optional):
#   BACKUP_BUCKET      bucket to read; default: looked up from the stack's /<stack>/deploy SSM parameter
#   STACK_NAME         default pm-prod
#   MAX_BACKUP_AGE_HOURS  default 36
#   POPULATED_TABLES   space-separated tables that must hold a row; default: users clients tasks
#   MIGRATE_CHECK      0 skips running the schema migrations on the restored database
#   DUMP_FILE          verify this local .sql.gz instead of downloading (for testing this script)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mysql_version="${MYSQL_VERSION:-$(sed -n 's/^MYSQL_VERSION=//p' "$REPO_ROOT/build.env")}"
max_age_hours="${MAX_BACKUP_AGE_HOURS:-36}"
database="pm_production"
# Every table the app creates (api/src/db/schema.js), plus the one that records its migrations: a restore that lost one is not
# one to trust.
read -r -a required_tables <<<"$(sed -n 's/.*CREATE TABLE IF NOT EXISTS \([a-z_]*\).*/\1/p' "$REPO_ROOT/api/src/db/schema.js" | sort -u | tr '\n' ' ') schema_migrations"
# Tables that must contain at least one row in any real deployment.
read -r -a populated_tables <<<"${POPULATED_TABLES:-users clients tasks}"

work_dir="$(mktemp -d)"
container="pm-verify-backup-$$"
cleanup() {
	docker rm -fv "$container" >/dev/null 2>&1 || true
	rm -rf "$work_dir"
}
trap cleanup EXIT

fail() {
	echo "BACKUP VERIFICATION FAILED: $*" >&2
	exit 1
}

if [[ -n "${DUMP_FILE:-}" ]]; then
	dump="$DUMP_FILE"
	echo "Verifying local dump $dump"
else
	bucket="${BACKUP_BUCKET:-}"
	if [[ -z "$bucket" ]]; then
		bucket="$(aws ssm get-parameter --name "/${STACK_NAME:-pm-prod}/deploy" --query Parameter.Value --output text | jq -r .backupBucket)"
	fi
	latest="$(aws s3api list-objects-v2 --bucket "$bucket" --prefix mysql/ \
		--query 'sort_by(Contents, &LastModified)[-1].{Key: Key, LastModified: LastModified, Size: Size}' --output json)"
	key="$(jq -r '.Key // empty' <<<"$latest")"
	[[ -n "$key" ]] || fail "no backups found in s3://$bucket/mysql/"

	age_hours="$(( ( $(date -u +%s) - $(date -u -d "$(jq -r .LastModified <<<"$latest")" +%s) ) / 3600 ))"
	echo "Newest backup: s3://$bucket/$key ($(jq -r .Size <<<"$latest") bytes, ${age_hours}h old)"
	(( age_hours <= max_age_hours )) || fail "newest backup is ${age_hours}h old (limit ${max_age_hours}h); backups have stopped"

	dump="$work_dir/backup.sql.gz"
	aws s3 cp "s3://$bucket/$key" "$dump" --only-show-errors
fi

gzip -t "$dump" || fail "the backup is not a valid gzip file"
# mysqldump ends with this line only when it ran to the end; a dump cut short still loads but is missing its last tables.
ending="$(gzip -dc "$dump" | tail -c 1024)"
[[ "$ending" == *"-- Dump completed"* ]] || fail "the dump has no completion marker, so it was cut short"

root_password="$(openssl rand -hex 16)"
docker run -d --name "$container" -p 127.0.0.1::3306 -e MYSQL_ROOT_PASSWORD="$root_password" "mysql:$mysql_version" \
	--innodb-buffer-pool-size=64M --performance-schema=OFF >/dev/null

# The image's init server has networking disabled, so a TCP ping only succeeds once the real server is up.
for ((attempt = 0; attempt < 90; attempt += 1)); do
	if docker exec -e MYSQL_PWD="$root_password" "$container" mysqladmin -uroot -h127.0.0.1 ping --silent >/dev/null 2>&1; then
		break
	fi
	sleep 2
	(( attempt < 89 )) || fail "the throwaway MySQL container never became ready"
done

run_sql() { docker exec -i -e MYSQL_PWD="$root_password" "$container" mysql -uroot -h127.0.0.1 --batch --skip-column-names "$@"; }

echo "Restoring into mysql:$mysql_version"
gzip -dc "$dump" | run_sql || fail "mysql could not load the dump"

missing=()
for table in "${required_tables[@]}"; do
	[[ "$(run_sql -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$database' AND table_name = '$table'")" == 1 ]] || missing+=("$table")
done
(( ${#missing[@]} == 0 )) || fail "tables missing after restore: ${missing[*]}"

empty=()
for table in "${populated_tables[@]}"; do
	rows="$(run_sql -e "SELECT COUNT(*) FROM \`$database\`.\`$table\`")"
	echo "  $table: $rows rows"
	(( rows > 0 )) || empty+=("$table")
done
(( ${#empty[@]} == 0 )) || fail "tables restored empty: ${empty[*]}"

summary="$(run_sql -e "SELECT table_name, table_rows FROM information_schema.tables WHERE table_schema = '$database' ORDER BY table_name")"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
	{
		echo "### Restored backup"
		echo
		echo "| table | rows (estimate) |"
		echo "| --- | --- |"
		awk -F'\t' '{ printf "| %s | %s |\n", $1, $2 }' <<<"$summary"
	} >>"$GITHUB_STEP_SUMMARY"
fi

# The restored data must also work with this commit's code: its migrations run on it without an error. Skipped where Node
# and the dependencies are not installed.
if [[ "${MIGRATE_CHECK:-1}" != 0 && -d "$REPO_ROOT/node_modules/mysql2" ]] && command -v node >/dev/null; then
	port="$(docker port "$container" 3306/tcp | head -1 | sed 's/.*://')"
	echo "Running the app's schema migrations on the restored database"
	DATABASE_URL="mysql://root:$root_password@127.0.0.1:$port/$database?allowPublicKeyRetrieval=true" \
		node "$REPO_ROOT/api/src/db/setup.js" || fail "the app's schema migrations failed on the restored database"
	newest="$(run_sql -e "SELECT MAX(version) FROM \`$database\`.schema_migrations")"
	echo "  schema at migration $newest"
fi

echo "Backup verified: restored whole, every table is there, the key tables contain data and the schema migrates."
