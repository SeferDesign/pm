#!/usr/bin/env bash
# Replaces the pm database with a backup: restore.sh [latest|<s3 key>]
set -euo pipefail

set -a
# shellcheck disable=SC1091
source /opt/pm/host.env
set +a

key="${1:-latest}"
if [[ "$key" == "latest" ]]; then
	key="$(aws s3api list-objects-v2 --bucket "$BACKUP_BUCKET" --prefix mysql/ \
		--query 'sort_by(Contents, &LastModified)[-1].Key' --output text)"
fi
if [[ -z "$key" || "$key" == "None" ]]; then
	echo "No backup found in s3://${BACKUP_BUCKET}/mysql/" >&2
	exit 1
fi

work="$(mktemp -d /opt/pm/restore.XXXXXX)"
trap 'rm -rf "$work"' EXIT
dump="$work/backup.sql.gz"
aws s3 cp "s3://${BACKUP_BUCKET}/${key}" "$dump" --only-show-errors
# mysqldump ends with this line only when it ran to the end: a dump cut short loads, without its last tables.
if ! gzip -t "$dump" || [[ "$(gzip -dc "$dump" | tail -c 1024)" != *"-- Dump completed"* ]]; then
	echo "s3://${BACKUP_BUCKET}/${key} is cut short; nothing was changed" >&2
	exit 1
fi

# The API is blue/green (pm-api-blue or pm-api-green): the live one is in the deploy state, and a host from before that has pm-api.
api="$(jq -r '.api // ""' /opt/pm/deploy-state.json 2>/dev/null || true)"
if [[ -z "$api" ]] || ! docker container inspect "$api" >/dev/null 2>&1; then api=pm-api; fi
# Nothing may write while the database is replaced.
docker stop "$api" >/dev/null

mysql_do() {
	docker exec -i pm-mysql sh -c "MYSQL_PWD=\"\$MYSQL_ROOT_PASSWORD\" exec $1"
}
# What is there now, kept on this host in case the backup turns out to be the wrong one.
safety="/opt/pm/before-restore-$(date -u +%Y-%m-%dT%H%M%SZ).sql.gz"
if ! mysql_do 'mysqldump -uroot --single-transaction --routines --triggers --set-gtid-purged=OFF --databases "$MYSQL_DATABASE"' </dev/null | gzip >"$safety"; then
	rm -f "$safety"
	docker start "$api" >/dev/null
	echo "Could not save the current database first; nothing was changed" >&2
	exit 1
fi
chmod 600 "$safety"

# Dropped first: tables newer than the backup would survive, and their migrations would then fail when they run again.
if ! { mysql_do 'mysql -uroot -e "DROP DATABASE IF EXISTS \`$MYSQL_DATABASE\`"' </dev/null && gzip -dc "$dump" | mysql_do 'mysql -uroot'; }; then
	echo "Restore failed, so the API is left stopped. The database as it was is in ${safety}" >&2
	exit 1
fi
docker start "$api" >/dev/null
echo "Restored s3://${BACKUP_BUCKET}/${key} (what it replaced is in ${safety})"
