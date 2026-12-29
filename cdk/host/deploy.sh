#!/usr/bin/env bash
# Invoked by /opt/pm/update.sh with PM_CONFIG (the stack's deploy parameter). Safe to rerun.
set -euo pipefail

# Shared with the other apps on this host, so two rollouts never compete for memory or prune each other's images.
exec 9>/var/lock/host-deploy.lock
flock 9

host_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cfg() { jq -r ".$1" <<<"$PM_CONFIG"; }

region="$AWS_REGION"
api_image="$(cfg api)"
web_image="$(cfg web)"
app_domain="$(cfg appDomain)"
api_domain="$(cfg apiDomain)"
log_group="$(cfg logGroup)"
secrets_parameter="$(cfg secretsParameter)"
timezone="$(cfg timezone)"
mysql_image="mysql:$(cfg mysqlVersion)"

cd /opt/pm
timedatectl set-timezone "$timezone"
umask 077
mkdir -p /opt/pm/backup-status
chmod 755 /opt/pm/backup-status
if [[ ! -f /opt/pm/backup-status/status.json ]]; then
	printf '%s\n' '{"state":"never","last_attempt_at":null,"last_successful_at":null,"last_successful_key":null,"last_error":null}' > /opt/pm/backup-status/status.json
fi
chmod 644 /opt/pm/backup-status/status.json

cat >/opt/pm/host.env <<EOF
AWS_REGION=${region}
AWS_DEFAULT_REGION=${region}
BACKUP_BUCKET=$(cfg backupBucket)
EOF

# Secrets live in a free SecureString parameter; generated values are created once and never rotated here.
error_file="$(mktemp)"
if ! secrets="$(aws ssm get-parameter --name "$secrets_parameter" --with-decryption --query Parameter.Value --output text 2>"$error_file")"; then
	if ! grep -q ParameterNotFound "$error_file"; then
		cat "$error_file" >&2
		exit 1
	fi
	secrets='{}'
fi
rm -f "$error_file"

# SES SMTP password = base64(0x04 || HMAC chain of the IAM secret), per the SES SMTP credentials docs.
ses_smtp_password() {
	local key message
	key="$(printf 'AWS4%s' "$1" | od -An -v -tx1 | tr -d ' \n')"
	for message in 11111111 "$region" ses aws4_request; do
		key="$(printf '%s' "$message" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$key" -binary | od -An -v -tx1 | tr -d ' \n')"
	done
	{ printf '\004'; printf 'SendRawEmail' | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$key" -binary; } | base64 | tr -d '\n'
}

smtp_username=""
smtp_password=""
if [[ -z "$(jq -r '.AWS_SES_SMTP_USERNAME // ""' <<<"$secrets")" ]]; then
	access_key="$(aws iam create-access-key --user-name "$(cfg sesSmtpUser)" --query AccessKey --output json)"
	smtp_username="$(jq -r .AccessKeyId <<<"$access_key")"
	smtp_password="$(ses_smtp_password "$(jq -r .SecretAccessKey <<<"$access_key")")"
	unset access_key
fi

# The API's own key for the CDN bucket (it can only add pictures), made once like the SES one.
cdn_key_id=""
cdn_key_secret=""
if [[ -z "$(jq -r '.CDN_AWS_ACCESS_KEY_ID // ""' <<<"$secrets")" ]]; then
	access_key="$(aws iam create-access-key --user-name "$(cfg cdnUser)" --query AccessKey --output json)"
	cdn_key_id="$(jq -r .AccessKeyId <<<"$access_key")"
	cdn_key_secret="$(jq -r .SecretAccessKey <<<"$access_key")"
	unset access_key
fi

completed="$(jq -c \
	--arg otp "$(openssl rand -hex 32)" \
	--arg tokens "$(openssl rand -hex 32)" \
	--arg mysql "$(openssl rand -hex 24)" \
	--arg root "$(openssl rand -hex 24)" \
	--arg smtp_username "$smtp_username" \
	--arg smtp_password "$smtp_password" \
	--arg cdn_key_id "$cdn_key_id" \
	--arg cdn_key_secret "$cdn_key_secret" '
	.OTP_SECRET_ENCRYPTION_KEY //= $otp
	| .MYSQL_PASSWORD //= $mysql
	| .MYSQL_ROOT_PASSWORD //= $root
	| .TOKEN_ENCRYPTION_KEY //= $tokens
	| if (.AWS_SES_SMTP_USERNAME // "") == "" then
		.AWS_SES_SMTP_USERNAME = $smtp_username | .AWS_SES_SMTP_PASSWORD = $smtp_password
	else . end
	| if (.CDN_AWS_ACCESS_KEY_ID // "") == "" then
		.CDN_AWS_ACCESS_KEY_ID = $cdn_key_id | .CDN_AWS_SECRET_ACCESS_KEY = $cdn_key_secret
	else . end' <<<"$secrets")"
if [[ "$completed" != "$(jq -c . <<<"$secrets")" ]]; then
	value_file="$(mktemp)"
	printf '%s' "$completed" >"$value_file"
	aws ssm put-parameter --name "$secrets_parameter" --type SecureString --overwrite \
		--value "file://$value_file" >/dev/null
	rm -f "$value_file"
fi
secrets="$completed"

jq -r '
	{
		MYSQL_DATABASE: "pm_production",
		MYSQL_USER: "pm",
		MYSQL_PASSWORD: .MYSQL_PASSWORD,
		MYSQL_ROOT_PASSWORD: .MYSQL_ROOT_PASSWORD
	} | to_entries[] | "\(.key)=\(.value)"' <<<"$secrets" >mysql.env

jq -r \
	--argjson secrets "$secrets" \
	--arg region "$region" \
	--arg zone "$(cfg hostedZoneName)" \
	--arg repository "$(cfg githubRepository)" \
	--arg app_url "https://$app_domain" \
	--arg api_url "https://$api_domain" \
	--arg cdn_bucket "$(cfg cdnBucket)" \
	--arg cdn_url "$(cfg cdnUrl)" \
	--arg timezone "$timezone" '
	{
		NODE_ENV: "production",
		TZ: $timezone,
		BUILD_ENV: "prod",
		PORT: "3000",
		TRUST_PROXY: "1",
		WAIT_FOR: "pm-mysql:3306",
		WAIT_FOR_TIMEOUT: "180",
		DATABASE_URL: "mysql://pm:\(.MYSQL_PASSWORD | @uri)@pm-mysql:3306/pm_production?allowPublicKeyRetrieval=true",
		OTP_SECRET_ENCRYPTION_KEY: .OTP_SECRET_ENCRYPTION_KEY,
		PUBLIC_APP_URL: $app_url,
		PUBLIC_API_URL: $api_url,
		CORS_ALLOWED_ORIGINS: $app_url,
		# The CDN: pasted pictures are kept in this bucket, with a key of their own, and served from its address (api/src/images.js).
		CDN_BUCKET: $cdn_bucket,
		CDN_PUBLIC_URL: $cdn_url,
		AWS_REGION: $region,
		AWS_ACCESS_KEY_ID: .CDN_AWS_ACCESS_KEY_ID,
		AWS_SECRET_ACCESS_KEY: .CDN_AWS_SECRET_ACCESS_KEY,
		SMTP_FROM: (.SMTP_FROM // "pm <noreply@\($zone)>"),
		TOKEN_ENCRYPTION_KEY: .TOKEN_ENCRYPTION_KEY,
		SYNC_INTERVAL_MINUTES: (.SYNC_INTERVAL_MINUTES // "10"),
		SYNC_FALLBACK_MINUTES: (.SYNC_FALLBACK_MINUTES // "60"),
		SYNC_VIEWING_MINUTES: (.SYNC_VIEWING_MINUTES // "5"),
		API_RATE_LIMIT: (.API_RATE_LIMIT // "1200")
	}
	# Where the releases are, so the apps can say when they are behind the newest one (api/src/release.js).
	+ (if $repository != "" and $repository != "null" then { GITHUB_REPOSITORY: $repository } else {} end)
	# Sign-in apps and the sources pm reads. Each is set once with `npm run cloud -- secret:set <KEY>`; blank turns that source off.
	+ ([ "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "CLICKUP_CLIENT_ID", "CLICKUP_CLIENT_SECRET", "LINEAR_CLIENT_ID", "LINEAR_CLIENT_SECRET",
	     "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "BIZ_LIVE_WEB_URL", "BIZ_LIVE_API_URL", "DISPATCH_WEB_URL", "GITHUB_TOKEN", "CLICKUP_API_TOKEN", "CLICKUP_TEAM_ID", "LINEAR_API_KEY",
	     "APNS_KEY", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_TOPIC" ]
	   | map({ key: ., value: (($secrets[.]) // "") }) | from_entries)
	+ (if .AWS_SES_SMTP_USERNAME != "" then {
		SMTP_HOST: "email-smtp.\($region).amazonaws.com",
		SMTP_PORT: "587",
		SMTP_SECURE: "false",
		SMTP_USER: .AWS_SES_SMTP_USERNAME,
		SMTP_PASSWORD: .AWS_SES_SMTP_PASSWORD
	} else {} end)
	| to_entries[] | "\(.key)=\(.value)"' <<<"$secrets" >api.env

cat >web.env <<EOF
NODE_ENV=production
TZ=${timezone}
NEXT_PUBLIC_TIMEZONE=${timezone}
PORT=3000
API_INTERNAL_URL=http://pm-caddy:8080
PUBLIC_APP_URL=https://${app_domain}
NEXT_TELEMETRY_DISABLED=1
EOF
# Whose pm this is (optional): a name and a logo path under web/public.
jq -r '{ BRAND_NAME: (.BRAND_NAME // ""), BRAND_LOGO: (.BRAND_LOGO // "") } | to_entries[] | select(.value != "") | "\(.key)=\(.value)"' <<<"$secrets" >>web.env

aws ecr get-login-password | docker login --username AWS --password-stdin "${api_image%%/*}" >/dev/null
# Pulled side by side: the images share their base layers, which Docker downloads once, and a failed pull stops the deploy.
pull_images=("$api_image" "$web_image" caddy:2-alpine)
# Keep the running database image stable during app releases; bump MYSQL_VERSION for a deliberate DB upgrade.
if ! docker image inspect "$mysql_image" >/dev/null 2>&1; then
	pull_images+=("$mysql_image")
fi
pull_pids=()
for image in "${pull_images[@]}"; do
	docker pull --quiet "$image" >/dev/null &
	pull_pids+=("$!")
done
for pull_pid in "${pull_pids[@]}"; do
	wait "$pull_pid"
done

docker network inspect pm >/dev/null 2>&1 || docker network create pm >/dev/null
# Other apps on this host join "edge" to be reached by Caddy, and leave their sites in this directory.
docker network inspect edge >/dev/null 2>&1 || docker network create edge >/dev/null
mkdir -p /opt/shared/caddy
chmod 755 /opt/shared /opt/shared/caddy

# Recreates a container only when its image, arguments, or referenced files change.
ensure_container() {
	local name="$1" image="$2" fingerprint_file="$3"
	shift 3
	local spec
	spec="$(container_spec "$image" "$fingerprint_file" "$@")"
	if [[ "$(docker container inspect --format '{{index .Config.Labels "pm.spec"}}' "$name" 2>/dev/null)" == "$spec" ]]; then
		docker start "$name" >/dev/null
		return
	fi
	docker rm -f "$name" >/dev/null 2>&1 || true
	docker run -d --name "$name" --network pm --restart unless-stopped --label "pm.spec=$spec" \
		--log-driver awslogs \
		--log-opt awslogs-region="$region" \
		--log-opt awslogs-group="$log_group" \
		--log-opt awslogs-stream="$name" \
		"$@" >/dev/null
	echo "Started $name"
}

container_spec() {
	local image="$1" fingerprint_file="$2"
	shift 2
	{ printf '%s\n' "$@"; docker image inspect --format '{{.Id}}' "$image"; cat "$fingerprint_file"; } \
		| sha256sum | cut -c1-16
}

deploy_state_file=/opt/pm/deploy-state.json
active_api=""
active_web=""
retired_containers=()
if [[ -f "$deploy_state_file" ]]; then
	active_api="$(jq -r '.api // ""' "$deploy_state_file")"
	active_web="$(jq -r '.web // ""' "$deploy_state_file")"
fi
if [[ -n "$active_api" ]] && ! docker container inspect "$active_api" >/dev/null 2>&1; then active_api=""; fi
if [[ -n "$active_web" ]] && ! docker container inspect "$active_web" >/dev/null 2>&1; then active_web=""; fi
if [[ -z "$active_api" ]] && docker container inspect pm-api >/dev/null 2>&1; then active_api=pm-api; fi
if [[ -z "$active_web" ]] && docker container inspect pm-web >/dev/null 2>&1; then active_web=pm-web; fi

save_deploy_state() {
	local temporary_file
	temporary_file="$(mktemp /opt/pm/deploy-state.XXXXXX)"
	jq -n --arg api "$active_api" --arg web "$active_web" '{api: $api, web: $web}' >"$temporary_file"
	chmod 600 "$temporary_file"
	mv -f "$temporary_file" "$deploy_state_file"
}

write_caddyfile() {
	local api_upstream="${1:-pm-api-blue}" web_upstream="${2:-pm-web-blue}" temporary_file
	local api_probe_upstream="${3:-$api_upstream}" web_probe_upstream="${4:-$web_upstream}"
	temporary_file="$(mktemp /opt/pm/Caddyfile.XXXXXX)"
	sed -e "s|__APP_DOMAIN__|${app_domain}|g" \
		-e "s|__API_DOMAIN__|${api_domain}|g" \
		-e "s|__ACME_EMAIL__|$(cfg acmeEmail)|g" \
		-e "s|__API_UPSTREAM__|${api_upstream}|g" \
		-e "s|__WEB_UPSTREAM__|${web_upstream}|g" \
		-e "s|__API_PROBE_UPSTREAM__|${api_probe_upstream}|g" \
		-e "s|__WEB_PROBE_UPSTREAM__|${web_probe_upstream}|g" \
		"$host_dir/Caddyfile.template" >"$temporary_file"
	chmod 644 "$temporary_file"
	cat "$temporary_file" >Caddyfile
	rm -f "$temporary_file"
}

caddy_running() {
	[[ "$(docker container inspect --format '{{.State.Running}}' pm-caddy 2>/dev/null || true)" == true ]]
}

reload_caddy() {
	docker exec pm-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
}

# The stack's user data makes a 1 GiB swapfile and is kept stable on purpose (changing it would replace the host), so room for a rollout is
# added here instead: a second 1 GiB swapfile, once, when there is disk to spare (the root volume is 8 GiB, so 2.5 GiB free). Rollouts start the new container beside the old one and
# only touch swap for pages that are already cold, so this is headroom, not something the services run on.
ensure_swap() {
	local swap_total_kb root_free_mb
	swap_total_kb="$(awk '$1 == "SwapTotal:" { print $2 }' /proc/meminfo)"
	if (( swap_total_kb >= 1572864 )); then return 0; fi
	root_free_mb="$(df -Pm / | awk 'NR == 2 { print $4 }')"
	if (( root_free_mb < 2560 )); then
		echo "Not adding swap: under 2.5 GiB free on the root volume." >&2
		return 0
	fi
	if [[ ! -f /swapfile2 ]]; then
		fallocate -l 1G /swapfile2 && chmod 600 /swapfile2 && mkswap /swapfile2 >/dev/null || { rm -f /swapfile2; return 0; }
	fi
	grep -q '^/swapfile2 ' /etc/fstab || echo "/swapfile2 none swap sw 0 0" >>/etc/fstab
	grep -qx /swapfile2 < <(swapon --show=NAME --noheadings) || swapon /swapfile2 || true
	echo "Added /swapfile2 (1 GiB) for rollouts"
}

check_rollout_capacity() {
	local available_kb swap_free_kb
	ensure_swap
	available_kb="$(awk '$1 == "MemAvailable:" { print $2 }' /proc/meminfo)"
	swap_free_kb="$(awk '$1 == "SwapFree:" { print $2 }' /proc/meminfo)"
	if (( available_kb + swap_free_kb < 786432 )); then
		echo "Not enough available memory and swap for a safe blue-green rollout; active containers were left unchanged." >&2
		return 1
	fi
}

wait_for_health() {
	local container="$1" health_path="$2" attempt
	for ((attempt = 0; attempt < 120; attempt += 1)); do
		if docker exec "$container" node -e \
			'fetch(process.argv[1], { redirect: "manual" }).then((response) => process.exit(response.status === 200 ? 0 : 1)).catch(() => process.exit(1))' \
			"http://127.0.0.1:3000${health_path}" >/dev/null 2>&1; then
			return 0
		fi
		if [[ "$(docker container inspect --format '{{.State.Running}}' "$container" 2>/dev/null || true)" != true ]]; then
			break
		fi
		sleep 1
	done
	echo "Health check failed for $container at ${health_path}; the active container is unchanged." >&2
	return 1
}

wait_for_proxy_health() {
	local container="$1" proxy_port="$2" health_path="$3" attempt
	for ((attempt = 0; attempt < 60; attempt += 1)); do
		if docker exec "$container" node -e \
			'fetch(process.argv[1], { redirect: "manual" }).then((response) => process.exit(response.status === 200 ? 0 : 1)).catch(() => process.exit(1))' \
			"http://pm-caddy:${proxy_port}${health_path}" >/dev/null 2>&1; then
			return 0
		fi
		sleep 1
	done
	echo "Caddy route health check failed for $container at ${health_path}; retaining the previous upstream." >&2
	return 1
}

switch_upstreams() {
	local next_api="$1" next_web="$2" probe_container="$3" proxy_port="$4" health_path="$5"
	local previous_api="$active_api" previous_web="$active_web" candidate_proxy_port
	if [[ "$proxy_port" == 8080 ]]; then candidate_proxy_port=8082; else candidate_proxy_port=8083; fi
	write_caddyfile "$previous_api" "$previous_web" "$next_api" "$next_web"
	if caddy_running; then
		if ! reload_caddy || ! wait_for_proxy_health "$probe_container" "$candidate_proxy_port" "$health_path"; then
			write_caddyfile "$previous_api" "$previous_web"
			reload_caddy || true
			return 1
		fi
		write_caddyfile "$next_api" "$next_web"
		if ! reload_caddy || ! wait_for_proxy_health "$probe_container" "$proxy_port" "$health_path"; then
			write_caddyfile "$previous_api" "$previous_web"
			reload_caddy || true
			return 1
		fi
	fi
	active_api="$next_api"
	active_web="$next_web"
	if ! save_deploy_state; then
		active_api="$previous_api"
		active_web="$previous_web"
		if caddy_running; then
			write_caddyfile "$previous_api" "$previous_web"
			reload_caddy || true
		fi
		return 1
	fi
}

rollout_service() {
	local service="$1" image="$2" fingerprint_file="$3" health_path="$4" active="$5"
	shift 5
	local spec active_spec base candidate retired next_api next_web
	spec="$(container_spec "$image" "$fingerprint_file" --memory=384m --memory-swap=512m "$@")"
	active_spec="$(docker container inspect --format '{{index .Config.Labels "pm.spec"}}' "$active" 2>/dev/null || true)"
	if [[ -n "$active" && "$active_spec" == "$spec" ]]; then
		docker start "$active" >/dev/null
		if wait_for_health "$active" "$health_path"; then
			ROLLOUT_CONTAINER="$active"
			ROLLOUT_RETIRED=""
			return 0
		fi
	fi
	check_rollout_capacity
	base="pm-${service}"
	case "$active" in
		"${base}-blue") candidate="${base}-green" ;;
		*) candidate="${base}-blue" ;;
	esac
	retired="$active"
	docker rm -f "$candidate" >/dev/null 2>&1 || true
	docker run -d --name "$candidate" --network pm --restart unless-stopped \
		--label "pm.spec=$spec" --memory=384m --memory-swap=512m \
		--log-driver awslogs --log-opt awslogs-region="$region" \
		--log-opt awslogs-group="$log_group" --log-opt awslogs-stream="$candidate" \
		"$@" >/dev/null
	if ! wait_for_health "$candidate" "$health_path"; then
		docker rm -f "$candidate" >/dev/null 2>&1 || true
		return 1
	fi
	if [[ "$service" == api ]]; then
		next_api="$candidate"
		next_web="$active_web"
	else
		next_api="$active_api"
		next_web="$candidate"
	fi
	if [[ "$service" == api ]]; then proxy_port=8080; else proxy_port=8081; fi
	if ! switch_upstreams "$next_api" "$next_web" "$candidate" "$proxy_port" "$health_path"; then
		docker rm -f "$candidate" >/dev/null 2>&1 || true
		return 1
	fi
	if [[ -n "$retired" ]]; then
		if caddy_running; then
			docker rm -f "$retired" >/dev/null
		else
			retired_containers+=("$retired")
		fi
	fi
	ROLLOUT_CONTAINER="$candidate"
	ROLLOUT_RETIRED="$retired"
}

ensure_caddy() {
	if docker container inspect pm-caddy >/dev/null 2>&1; then
		# A container made before the shared sites directory existed is replaced; certificates are in named volumes.
		if [[ "$(docker container inspect --format '{{range .Mounts}}{{println .Destination}}{{end}}' pm-caddy)" != *"/etc/caddy/sites"* ]]; then
			docker rm -f pm-caddy >/dev/null
		fi
	fi
	if docker container inspect pm-caddy >/dev/null 2>&1; then
		docker start pm-caddy >/dev/null
	else
		docker run -d --name pm-caddy --network pm --restart unless-stopped \
			--log-driver awslogs --log-opt awslogs-region="$region" \
			--log-opt awslogs-group="$log_group" --log-opt awslogs-stream=pm-caddy \
			-p 80:80 -p 443:443 -p 443:443/udp \
			-v /opt/pm/Caddyfile:/etc/caddy/Caddyfile:ro -v /opt/shared/caddy:/etc/caddy/sites:ro \
			-v caddy_data:/data -v caddy_config:/config \
			caddy:2-alpine >/dev/null
		echo "Started pm-caddy"
	fi
	if [[ "$(docker container inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' pm-caddy)" != *edge* ]]; then
		docker network connect edge pm-caddy
	fi
}

# The database lives on its own EBS volume (created by the stack, snapshotted daily by Data Lifecycle Manager),
# mounted at /opt/pm/data, so it survives replacing the root volume and has its own snapshots and alarm.
data_volume_id="$(jq -r '.dataVolumeId // ""' <<<"$PM_CONFIG")"
data_dir=/opt/pm/data
mysql_data_dir="$data_dir/mysql"
# Written to the root volume once MySQL moves, so a missing data volume can never silently fall back to stale data.
mysql_moved_marker=/opt/pm/mysql-on-data-volume

find_data_device() {
	local serial="${data_volume_id//-/}" device
	device="/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${serial}"
	if [[ -e "$device" ]]; then echo "$device"; return; fi
	lsblk -dno NAME,SERIAL 2>/dev/null | awk -v serial="$serial" '$2 == serial { print "/dev/" $1; exit }'
}

# Formats (only if blank), mounts, and records the data volume in fstab. Returns 1 if it is not attached yet.
mount_data_volume() {
	[[ -n "$data_volume_id" ]] || return 1
	mkdir -p "$data_dir"
	if mountpoint -q "$data_dir"; then return 0; fi
	local device attempt
	for ((attempt = 0; attempt < 30; attempt += 1)); do
		device="$(find_data_device)"
		[[ -n "$device" ]] && break
		sleep 2
	done
	if [[ -z "${device:-}" ]]; then
		echo "Data volume $data_volume_id is not attached yet." >&2
		return 1
	fi
	# Never format a volume that already holds a filesystem.
	if ! blkid "$device" >/dev/null 2>&1; then mkfs.xfs -L pm-data "$device" >/dev/null; fi
	grep -q '^LABEL=pm-data ' /etc/fstab || echo "LABEL=pm-data $data_dir xfs defaults,nofail 0 2" >>/etc/fstab
	mount "$data_dir"
}

mysql_storage_args=()
if mount_data_volume; then
	mkdir -p "$mysql_data_dir"
	touch "$mysql_moved_marker"
	# --mount, unlike -v, refuses to start (instead of silently creating an empty directory) if the path is missing.
	mysql_storage_args=(--mount "type=bind,source=$mysql_data_dir,target=/var/lib/mysql")
elif [[ -f "$mysql_moved_marker" ]]; then
	echo "MySQL lives on the data volume but it is not mounted; refusing to start it on stale data." >&2
	exit 1
else
	echo "The data volume is not attached yet; the database is not started." >&2
	exit 1
fi

ensure_container pm-mysql "$mysql_image" /opt/pm/mysql.env \
	--env-file mysql.env "${mysql_storage_args[@]}" -p 127.0.0.1:3306:3306 \
	"$mysql_image" \
	--character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci \
	--innodb-buffer-pool-size=64M --performance-schema=OFF --max-connections=30 --skip-name-resolve

if docker container inspect pm-caddy >/dev/null 2>&1; then docker start pm-caddy >/dev/null; fi
if [[ -n "$active_api" && -n "$active_web" ]] && caddy_running; then
	write_caddyfile "$active_api" "$active_web"
	reload_caddy
fi

api_args=(--env-file api.env "$api_image")
web_args=(--env-file web.env --init "$web_image")
# Both services run blue/green: the new container must pass its health check before Caddy switches to it.
rollout_service api "$api_image" /opt/pm/api.env /v1/health "$active_api" "${api_args[@]}"
active_api="$ROLLOUT_CONTAINER"
rollout_service web "$web_image" /opt/pm/web.env /healthz "$active_web" "${web_args[@]}"
active_web="$ROLLOUT_CONTAINER"
save_deploy_state

if ! caddy_running; then
	write_caddyfile "$active_api" "$active_web"
fi
ensure_caddy
wait_for_proxy_health "$active_api" 8080 /v1/health
wait_for_proxy_health "$active_web" 8081 /healthz
for retired in "${retired_containers[@]}"; do
	docker rm -f "$retired" >/dev/null 2>&1 || true
done

cat >/etc/systemd/system/pm-backup.service <<EOF
[Unit]
Description=Back up the pm MySQL database to S3
After=docker.service

[Service]
Type=oneshot
ExecStart=${host_dir}/backup.sh
EOF
cat >/etc/systemd/system/pm-backup.timer <<'EOF'
[Unit]
Description=Nightly pm MySQL backup

[Timer]
OnCalendar=*-*-* 08:00:00 UTC
RandomizedDelaySec=15m
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now pm-backup.timer >/dev/null

cat >/etc/systemd/system/pm-metrics.service <<EOF
[Unit]
Description=Publish pm host health metrics to CloudWatch
After=docker.service

[Service]
Type=oneshot
ExecStart=${host_dir}/report-metrics.sh
EOF
cat >/etc/systemd/system/pm-metrics.timer <<'EOF'
[Unit]
Description=Publish pm host health metrics every five minutes

[Timer]
OnCalendar=*:0/5
AccuracySec=30s

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now pm-metrics.timer >/dev/null

docker image prune -af >/dev/null
echo "Deployed ${api_image##*/} and ${web_image##*/}"
