#!/usr/bin/env bash

# Asks a running PM app to quit the way ⌘Q does, so a recording in progress asks first ("Keep Recording" / "Stop and Quit")
# instead of being killed mid-file, and waits for the answer. Exits 0 when PM is not running or has quit, 1 when it is still
# running (a recording was kept), so the caller leaves it alone. Never `pkill` PM to replace it: that cuts a recording off.
# WAIT_SECONDS (default 120) is how long to wait for someone to answer the question. With TEST_ENV=1 it is the test build ("PM Test")
# that is asked, and the live app is left alone (scripts/test_env.sh).

set -euo pipefail

BUNDLE_ID="${APP_BUNDLE_ID:-com.seferdesign.pm}"
PROCESS_NAME="PM"
if [[ "${TEST_ENV:-0}" == "1" ]]; then
  BUNDLE_ID="$BUNDLE_ID.test"
  PROCESS_NAME="PM Test"
fi
WAIT_SECONDS="${WAIT_SECONDS:-120}"

running() { pgrep -x "$PROCESS_NAME" >/dev/null 2>&1; }

running || exit 0

echo "Asking $PROCESS_NAME to quit (if it is recording you will be asked first)…"
osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true

for ((waited = 0; waited < WAIT_SECONDS; waited++)); do
  running || exit 0
  sleep 1
done

echo "$PROCESS_NAME is still running (a recording was kept, or the question is unanswered). Not replacing it." >&2
exit 1
