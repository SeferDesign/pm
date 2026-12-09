#!/usr/bin/env bash
# Proves the newest production backup can actually be restored: downloads it, loads it into a throwaway MySQL
# container, and checks that the key tables exist and hold data. Exits non-zero (loudly) if anything is off.
#
# Needs AWS credentials that can read the backup bucket and the stack's deploy parameter (the weekly
# "Verify backup" workflow assumes a read-only role for this), plus Docker, jq and gzip.
#
# Usage: scripts/verify-backup.sh
# Environment (all optional):
#   BACKUP_BUCKET      bucket to read; default: looked up from the stack's /<stack>/deploy SSM parameter
#   STACK_NAME         default pm-prod
#   MAX_BACKUP_AGE_HOURS  default 36
#   DUMP_FILE          verify this local .sql.gz instead of downloading (for testing this script)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mysql_version="${MYSQL_VERSION:-$(sed -n 's/^MYSQL_VERSION=//p' "$REPO_ROOT/build.env")}"
max_age_hours="${MAX_BACKUP_AGE_HOURS:-36}"
database="pm_production"
required_tables=(users clients projects tasks accounts settings)
# Tables that must contain at least one row in any real deployment.
populated_tables=(users)

work_dir="$(mktemp -d)"
container="pm-verify-backup-$$"
cleanup() {
	docker rm -f "$container" >/dev/null 2>&1 || true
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

root_password="$(openssl rand -hex 16)"
docker run -d --name "$container" -e MYSQL_ROOT_PASSWORD="$root_password" "mysql:$mysql_version" \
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

echo "Backup verified: restored and the key tables contain data."
