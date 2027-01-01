#!/usr/bin/env bash
# Runs the API contract tests (api/test/contracts.test.js) against a throwaway MySQL in Docker, never the stack's own, and
# removes it afterwards. `check` (the default) compares the API's answers with contracts/*.json; `update` writes them again
# after a deliberate API change (then run `npm run test:cli` and `npm run test:apple`).
set -euo pipefail
cd "$(dirname "$0")/.."

mode="${1:-check}"
case "$mode" in check|update) ;; *) echo "usage: $0 [check|update]" >&2; exit 2 ;; esac

name="pm-contract-mysql-$$"
password="contract-only"
cleanup() { docker rm -fv "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --rm --name "$name" -e MYSQL_ROOT_PASSWORD="$password" -p 127.0.0.1::3306 mysql:8.4 --mysql-native-password=ON >/dev/null
port="$(docker port "$name" 3306/tcp | head -1 | sed 's/.*://')"
for _ in $(seq 1 60); do
  # The first password login is refused until the server is ready; the account then needs the plugin the driver can use.
  if docker exec "$name" mysql -uroot -p"$password" -e "ALTER USER 'root'@'%' IDENTIFIED WITH mysql_native_password BY '$password'" >/dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
[ "${ready:-}" = 1 ] || { echo "MySQL did not start" >&2; exit 1; }

export TEST_DATABASE_URL="mysql://root:$password@127.0.0.1:$port"
[ "$mode" = update ] && export UPDATE_CONTRACTS=1
node --test api/test/contracts.test.js
[ "$mode" = update ] && echo "contracts/ rewritten. Review the diff, then run the CLI and Apple tests."
