#!/usr/bin/env bash
# Uses AWS_PROFILE or AWS_* credentials if set, otherwise the repo's 1Password AWS shell plugin credential.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
STACK_NAME="pm-prod"

usage() {
	cat <<'EOF'
Usage: npm run cloud -- <command> [arguments]

Commands:
  diff                 Show pending infrastructure changes
  deploy               Build images, push them, and deploy the stack
  redeploy             Re-run the deploy script on the host (reloads secrets)
  sh                   Open a shell on the host (SSM)
  exec <api|web|mysql> [cmd]
                       Run a command in a container (default: sh)
  logs [api|web|mysql|caddy]
                       Tail container logs (default: all)
  db:tunnel [port]     Forward localhost:<port> (default 13306) to MySQL on the host
  db:backup            Back up the database to S3 now (also runs nightly)
  db:backups           List backups in S3
  db:restore [key]     Replace the database with a backup (default: latest)
  user:create [email]  Make the person who signs in (prompts for a password; at least 8 characters)
  secret:set <KEY>     Set an app secret (prompts), then redeploy
  secret:copy <KEY>... Set secrets from the same names in .env (no prompt), for values you already keep there
EOF
}

if [[ "$#" -eq 0 || "$1" == "-h" || "$1" == "--help" ]]; then
	usage
	[[ "$#" -gt 0 ]] && exit 0
	exit 2
fi

command_name="$1"
shift

# Who and where this deployment is (domains, hosted zone, emails, GitHub repository) lives in .env, not the repository.
if [[ -f "$REPO_ROOT/.env" ]]; then
	set -a
	# shellcheck disable=SC1091
	source "$REPO_ROOT/.env"
	set +a
fi

# The zsh `aws` alias (op plugin) doesn't apply inside scripts or the CDK, so export its credentials once.
if [[ -z "${AWS_PROFILE:-}${AWS_ACCESS_KEY_ID:-}" ]] && command -v op >/dev/null; then
	eval "$(cd "$REPO_ROOT" && op plugin run -- aws configure export-credentials --format env)"
fi
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"

output() {
	aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
		--query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

run_on_host() {
	local instance_id command_id
	instance_id="$(output InstanceId)"
	command_id="$(aws ssm send-command --instance-ids "$instance_id" --document-name AWS-RunShellScript \
		--comment "$(printf 'pm: %s' "${2:-$1}" | cut -c1-100)" --parameters "$(jq -cn --arg command "$1" '{commands: [$command]}')" \
		--query Command.CommandId --output text)"
	aws ssm wait command-executed --command-id "$command_id" --instance-id "$instance_id" || true
	aws ssm get-command-invocation --command-id "$command_id" --instance-id "$instance_id" \
		--query '[Status,StandardOutputContent,StandardErrorContent]' --output text
}

case "$command_name" in
	diff)
		exec npm --prefix "$REPO_ROOT/cdk" run diff -- "$@"
		;;
	deploy)
		exec npm --prefix "$REPO_ROOT/cdk" run deploy -- "$@"
		;;
	redeploy)
		run_on_host /opt/pm/update.sh
		;;
	sh)
		exec aws ssm start-session --target "$(output InstanceId)"
		;;
	exec)
		service_name="${1:-api}"
		shift || true
		container_command="${*:-sh}"
		# api and web roll out blue/green, so the live container's name is read from the host's deploy state.
		container="pm-${service_name}"
		[[ "$service_name" == api || "$service_name" == web ]] && container="\$(jq -r .${service_name} /opt/pm/deploy-state.json)"
		exec aws ssm start-session --target "$(output InstanceId)" \
			--document-name AWS-StartInteractiveCommand \
			--parameters "command=sudo docker exec -it ${container} ${container_command}"
		;;
	logs)
		log_group="$(output LogGroupName)"
		if [[ -n "${1:-}" ]]; then
			exec aws logs tail "$log_group" --follow --log-stream-name-prefix "pm-$1"
		fi
		exec aws logs tail "$log_group" --follow
		;;
	db:tunnel)
		local_port="${1:-13306}"
		printf 'User pm / database pm_production. Password: aws ssm get-parameter --with-decryption --name %s --query Parameter.Value --output text | jq -r .MYSQL_PASSWORD\n' "$(output SecretsParameterName)"
		exec aws ssm start-session --target "$(output InstanceId)" \
			--document-name AWS-StartPortForwardingSession \
			--parameters "portNumber=3306,localPortNumber=${local_port}"
		;;
	db:backup)
		run_on_host /opt/pm/host/backup.sh
		;;
	db:backups)
		exec aws s3 ls "s3://$(output BackupBucketName)/mysql/"
		;;
	db:restore)
		backup_key="${1:-latest}"
		if [[ ! "$backup_key" =~ ^(latest|mysql/[A-Za-z0-9._:-]+\.sql\.gz)$ ]]; then
			printf 'Expected "latest" or a key like mysql/pm-2026-09-30T080000Z.sql.gz\n' >&2
			exit 2
		fi
		read -rp "Replace the production database with ${backup_key}? Type 'restore' to continue: " confirmation
		[[ "$confirmation" == "restore" ]] || exit 1
		run_on_host "/opt/pm/host/restore.sh ${backup_key}"
		;;
	user:create)
		email="${1:-${SEED_USER_EMAIL:-}}"
		[[ -n "$email" ]] || read -rp "Email: " email
		[[ "$email" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || { printf 'That does not look like an email address.\n' >&2; exit 2; }
		read -rsp "Password for ${email} (8+ characters): " password
		printf '\n'
		[[ ${#password} -ge 8 ]] || { printf 'The password needs at least 8 characters.\n' >&2; exit 2; }
		# The password must not travel in the command (SSM keeps command text and AWS logs it). It waits for a moment in the
		# encrypted secrets parameter, which the host reads, and is removed again even if the command fails.
		parameter_name="$(output SecretsParameterName)"
		put_secrets() {
			local file
			file="$(mktemp)"
			printf '%s' "$1" >"$file"
			aws ssm put-parameter --name "$parameter_name" --type SecureString --overwrite --value "file://$file" >/dev/null
			rm -f "$file"
		}
		secrets="$(aws ssm get-parameter --name "$parameter_name" --with-decryption --query Parameter.Value --output text)"
		clear_password() { put_secrets "$(jq -c 'del(.PENDING_USER_PASSWORD)' <<<"$secrets")"; }
		trap clear_password EXIT
		put_secrets "$(jq -c --arg password "$password" '.PENDING_USER_PASSWORD = $password' <<<"$secrets")"
		unset password
		run_on_host "set -e; export AWS_DEFAULT_REGION=${AWS_REGION}; pending=\$(aws ssm get-parameter --name ${parameter_name} --with-decryption --query Parameter.Value --output text | jq -r .PENDING_USER_PASSWORD); docker exec -e NODE_ENV=production -e SEED_USER_EMAIL='${email}' -e SEED_USER_PASSWORD=\"\$pending\" \$(jq -r .api /opt/pm/deploy-state.json) node api/src/db/seed-user.js" "make the sign-in user ${email}"
		;;
	secret:copy)
		[[ "$#" -gt 0 ]] || { printf 'Usage: npm run cloud -- secret:copy <KEY> [<KEY>...]\n' >&2; exit 2; }
		parameter_name="$(output SecretsParameterName)"
		current="$(aws ssm get-parameter --name "$parameter_name" --with-decryption --query Parameter.Value --output text)"
		for key in "$@"; do
			[[ "$key" =~ ^[A-Z][A-Z0-9_]*$ ]] || { printf '%s is not a secret name.\n' "$key" >&2; exit 2; }
			value="${!key:-}"
			[[ -n "$value" ]] || { printf '%s is not set in .env, so nothing was changed.\n' "$key" >&2; exit 2; }
			current="$(jq -c --arg key "$key" --arg value "$value" '.[$key] = $value' <<<"$current")"
		done
		value_file="$(mktemp)"
		trap 'rm -f "$value_file"' EXIT
		printf '%s' "$current" >"$value_file"
		aws ssm put-parameter --name "$parameter_name" --type SecureString --overwrite --value "file://$value_file" >/dev/null
		printf 'Set %s from .env. Run `npm run cloud -- redeploy` to apply.\n' "$*"
		;;
	secret:set)
		key="${1:?Usage: npm run cloud -- secret:set <KEY>}"
		parameter_name="$(output SecretsParameterName)"
		read -rsp "Value for ${key}: " value
		printf '\n'
		current="$(aws ssm get-parameter --name "$parameter_name" --with-decryption --query Parameter.Value --output text)"
		value_file="$(mktemp)"
		trap 'rm -f "$value_file"' EXIT
		jq -c --arg key "$key" --arg value "$value" '.[$key] = $value' <<<"$current" >"$value_file"
		aws ssm put-parameter --name "$parameter_name" --type SecureString --overwrite --value "file://$value_file" >/dev/null
		printf 'Updated %s. Run `npm run cloud -- redeploy` to apply.\n' "$key"
		;;
	*)
		printf 'Unknown cloud command: %s\n\n' "$command_name" >&2
		usage >&2
		exit 2
		;;
esac
