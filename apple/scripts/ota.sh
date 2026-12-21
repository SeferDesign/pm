#!/usr/bin/env bash
# Sends a new iPhone build over your tailnet, no TestFlight and no cable: scripts/ota.sh [publish|stop|status]
#
#   publish (the default)  Build the iPhone and iPad app signed for development, then hand it to tailflight, which zips it into an
#                          IPA, writes the install page and manifest, and serves them to your tailnet with `tailscale serve` (HTTPS,
#                          a real certificate, so Safari accepts the itms-services link). Then open the printed address on the
#                          iPhone (it needs Tailscale on) and tap Install. OTA_BUILD=0 skips the build and only serves what is
#                          already in build/ota.
#   status                 Show what is being served and the address to open.
#   stop                   Stop serving (the files stay in build/ota).
#
# Serving is tailflight's (a separate tool, so other apps can send builds the same way; docs/apple.md): install it with pipx (its README has the line), or
# point TAILFLIGHT at a checkout's bin/tailflight. This script is what is pm's: the build, and the push to the phone.
#
# Signing is what `make install-iphone` uses: your development team (apple/PM/LocalSigning.xcconfig) and the Apple account
# signed in to Xcode. The iPhone has to be registered on that account, which a first `make install-iphone` does. The build
# is signed for development, so it installs only on registered devices, with the sandbox push service like any Xcode run.
# When it is up, pm also pushes a notification to the iPhone; tapping it opens the install prompt (OTA_NOTIFY=0 skips that).
# It stops serving by itself after OTA_MINUTES (default 10; 0 keeps it up), and each send starts the time again.
# OTA_PORT (default 38443; never 443, which is left alone) is the HTTPS port on your tailnet name; OTA_LOCAL_PORT (default 38444)
# is the web server on 127.0.0.1 behind it. The Mac has to be awake and online while the phone installs; after a restart, run
# this again with OTA_BUILD=0 to serve the last build.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT="$APPLE_DIR/build/ota"
PORT="${OTA_PORT:-38443}"
LOCAL_PORT="${OTA_LOCAL_PORT:-38444}"
MINUTES="${OTA_MINUTES:-10}"
action="${1:-publish}"

# Run by tailflight once the build is up (see notify_phone below), with its address and the build in TAILFLIGHT_*.
if [[ "$action" == "notify" ]]; then
  :
elif [[ $# -gt 1 || ! "$action" =~ ^(publish|stop|status)$ ]]; then
  echo "Usage: $(basename "$0") [publish|stop|status]" >&2
  exit 64
fi

TAILFLIGHT="${TAILFLIGHT:-$(command -v tailflight || true)}"
if [[ "$action" != "notify" && ( -z "$TAILFLIGHT" || ! -x "$TAILFLIGHT" ) ]]; then
  echo "tailflight is required but not found. Install it with pipx (its README has the line), or set TAILFLIGHT to a checkout's bin/tailflight." >&2
  exit 1
fi
ota() { "$TAILFLIGHT" "$@" --out "$OUT" --port "$PORT" --local-port "$LOCAL_PORT"; }

# Tell the phone: pm pushes "a new build is ready" to your iPhone and iPad, and the tap opens the install prompt. It needs `pm login`
# and a push channel in pm's notification settings, and never fails the send. OTA_NOTIFY=0 turns it off.
notify_phone() {
  command -v pm >/dev/null 2>&1 || { echo "pm is not installed, so no notification." >&2; return 1; }
  pm status >/dev/null 2>&1 || true   # refreshes an expired sign-in
  local config="${PM_CONFIG:-$HOME/.pm/config.json}" api token reply
  { read -r api; read -r token; } < <(python3 -c '
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except (OSError, ValueError):
    d = {}
print(d.get("url", ""))
print((d.get("oauth") or {}).get("access_token") or d.get("token") or "")' "$config")
  [[ -n "$api" && -n "$token" ]] || { echo "Not signed in to pm (pm login), so no notification." >&2; return 1; }
  # The sign-in goes to curl on stdin, not on its command line, where other programs could read it.
  reply="$(printf 'header = "Authorization: Bearer %s"\n' "$token" | curl -sS --max-time 20 -K - -X POST "${api%/}/v1/notifications/build" \
    -H 'Content-Type: application/json' \
    -d "{\"url\":\"$TAILFLIGHT_URL\",\"version\":\"$TAILFLIGHT_VERSION\",\"build\":\"$TAILFLIGHT_BUILD\"}" 2>&1)" || { echo "Could not reach pm to send the notification: $reply" >&2; return 1; }
  python3 -c '
import json, sys
try:
    d = json.loads(sys.argv[1])
except ValueError:
    d = {}
print("Notification: " + str(d.get("push") or d.get("error") or sys.argv[1])[:200])' "$reply"
}

case "$action" in
  notify) notify_phone || true; exit 0 ;;
  stop) ota stop; exit 0 ;;
  status) ota status; exit 0 ;;
esac

# Everything the page shows about pm comes from here (the version and build come from the build below).
publish_args=(--title PM --icon "$APPLE_DIR/PM/Assets.xcassets/AppIconDark.imageset/pm-dark.svg" --minutes "$MINUTES")
[[ "${OTA_NOTIFY:-1}" == "0" ]] || publish_args+=(--on-ready "bash '$SCRIPT_DIR/ota.sh' notify")

if [[ "${OTA_BUILD:-1}" != "0" ]]; then
  source "$SCRIPT_DIR/version.sh"
  source "$SCRIPT_DIR/quiet.sh"
  source "$SCRIPT_DIR/local_signing.sh"
  use_local_signing "$APPLE_DIR"
  release_version_settings
  pm_version="${VERSION_SETTINGS[0]#PM_VERSION=}"
  build_number="${BETA_BUILD_NUMBER:-$(date -u +%y%m%d%H%M)}"

  # The same build `make install-iphone` makes (Debug, signed with your development profile, which has your registered devices),
  # in a folder of its own that is kept, so only what changed is compiled again (seconds, not an archive and an export). The
  # sandbox push service matches this build, as it does an Xcode run.
  derived="$APPLE_DIR/build/ota-derived"
  run_quiet "Building the iPhone app (build $build_number)" xcodebuild \
    -project "$APPLE_DIR/PM.xcodeproj" -scheme PM -configuration Debug \
    -destination "generic/platform=iOS" -derivedDataPath "$derived" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    CURRENT_PROJECT_VERSION="$build_number" APS_ENVIRONMENT=development \
    ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} build

  app="$derived/Build/Products/Debug-iphoneos/PM.app"
  [[ -d "$app" ]] || { echo "Built app not found: $app" >&2; exit 1; }
  publish_args+=(--app "$app" --app-version "$pm_version" --build "$build_number")
fi

# tailflight names the build, writes the page and serves it. The app reads the page's latest.json and /status.json (BuildUpdates.swift).
ota publish ${publish_args[@]+"${publish_args[@]}"}
