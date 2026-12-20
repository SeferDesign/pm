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

aws s3 cp "s3://${BACKUP_BUCKET}/${key}" - --only-show-errors |
	gunzip |
	docker exec -i pm-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot'
# The API is blue/green (pm-api-blue or pm-api-green): the live one is in the deploy state, and a host from before that has pm-api.
api="$(jq -r '.api // ""' /opt/pm/deploy-state.json 2>/dev/null || true)"
if [[ -z "$api" ]] || ! docker container inspect "$api" >/dev/null 2>&1; then api=pm-api; fi
docker restart "$api" >/dev/null
echo "Restored s3://${BACKUP_BUCKET}/${key}"
