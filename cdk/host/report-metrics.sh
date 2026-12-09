#!/usr/bin/env bash
# Publishes host health metrics to CloudWatch (run every five minutes by pm-metrics.timer).
# DiskUsedPercent{Mount} for each mounted volume, and BackupAgeHours: hours since the last good backup.
# BackupAgeHours is omitted until a backup has succeeded, so the alarm treats "no data" as a problem.
set -euo pipefail

set -a
# shellcheck disable=SC1091
source /opt/pm/host.env
set +a

namespace="Pm/Host"
status_file="${BACKUP_STATUS_FILE:-/opt/pm/backup-status/status.json}"
metrics='[]'

add_metric() {
	local name="$1" value="$2" unit="$3" dimension="${4:-}"
	metrics="$(jq -c --arg name "$name" --argjson value "$value" --arg unit "$unit" --arg dimension "$dimension" '
		. + [{MetricName: $name, Value: $value, Unit: $unit}
			+ (if $dimension == "" then {} else {Dimensions: [{Name: "Mount", Value: $dimension}]} end)]' <<<"$metrics")"
}

disk_used_percent() { df --output=pcent "$1" | tail -n 1 | tr -dc '0-9'; }

add_metric DiskUsedPercent "$(disk_used_percent /)" Percent root
if mountpoint -q /opt/pm/data; then
	add_metric DiskUsedPercent "$(disk_used_percent /opt/pm/data)" Percent data
fi

last_successful_at="$(jq -r '.last_successful_at // empty' "$status_file" 2>/dev/null || true)"
if [[ -n "$last_successful_at" ]]; then
	last_successful_epoch="$(date -u -d "$last_successful_at" +%s)"
	age_hours="$(awk -v now="$(date -u +%s)" -v then="$last_successful_epoch" 'BEGIN { printf "%.2f", (now - then) / 3600 }')"
	add_metric BackupAgeHours "$age_hours" Count
fi

aws cloudwatch put-metric-data --namespace "$namespace" --metric-data "$metrics"
