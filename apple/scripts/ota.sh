#!/usr/bin/env bash
# Sends a new iPhone build over your tailnet, no TestFlight and no cable: scripts/ota.sh [publish|stop|status]
#
#   publish (the default)  Build the iPhone and iPad app signed for development, zip it into an IPA, write an install page and
#                          manifest next to it, and serve them to your tailnet with `tailscale serve` (HTTPS, a real
#                          certificate, so Safari accepts the itms-services link). Then open the printed address on the
#                          iPhone (it needs Tailscale on) and tap Install. OTA_BUILD=0 skips the build and only serves
#                          what is already in build/ota.
#   status                 Show what is being served and the address to open.
#   stop                   Stop serving (the files stay in build/ota).
#
# Signing is what `make install-iphone` uses: your development team (apple/PM/LocalSigning.xcconfig) and the Apple account
# signed in to Xcode. The iPhone has to be registered on that account, which a first `make install-iphone` does. The build
# is signed for development, so it installs only on registered devices, with the sandbox push service like any Xcode run.
# When it is up, pm also pushes a notification to the iPhone; tapping it opens the install prompt (OTA_NOTIFY=0 skips that).
# It stops serving by itself after OTA_MINUTES (default 10; 0 keeps it up), and each send starts the time again.
# OTA_PORT (default 38443; never 443, which is left alone) is the HTTPS port on your tailnet name. The files come from a small web server on 127.0.0.1
# (OTA_LOCAL_PORT, default 38444) because the Tailscale app is sandboxed and cannot read your folders itself. The Mac has to be
# awake and online while the phone installs; after a restart, run this again with OTA_BUILD=0 to serve the last build.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT="$APPLE_DIR/build/ota"
PORT="${OTA_PORT:-38443}"
LOCAL_PORT="${OTA_LOCAL_PORT:-38444}"
PID_FILE="$APPLE_DIR/build/ota-server.pid"
EXPIRE_FILE="$APPLE_DIR/build/ota-expire.pid"
MINUTES="${OTA_MINUTES:-10}"
action="${1:-publish}"

if [[ $# -gt 1 || ! "$action" =~ ^(publish|stop|status)$ ]]; then
  echo "Usage: $(basename "$0") [publish|stop|status]" >&2
  exit 64
fi
if [[ ! "$MINUTES" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
  echo "OTA_MINUTES must be a number of minutes (0 keeps it up until you stop it)." >&2
  exit 64
fi
if [[ ! "$PORT" =~ ^[0-9]+$ || ! "$LOCAL_PORT" =~ ^[0-9]+$ ]]; then
  echo "OTA_PORT and OTA_LOCAL_PORT must be port numbers." >&2
  exit 64
fi
# 443 is the tailnet name's default HTTPS port, which pm, or anything else already served with `tailscale serve`, may be using.
# This script never takes it over (not to serve, and not to turn off on stop).
if [[ "$PORT" == "443" ]]; then
  echo "OTA_PORT cannot be 443: that port is left alone so it never conflicts with anything else on your tailnet. Use another (default 38443)." >&2
  exit 64
fi

# The App Store build of Tailscale keeps its command inside the app.
TAILSCALE="$(command -v tailscale || true)"
[[ -n "$TAILSCALE" ]] || TAILSCALE="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
if [[ ! -x "$TAILSCALE" ]]; then
  echo "Tailscale is required but not found. Install it from https://tailscale.com/download and sign in." >&2
  exit 1
fi

# This Mac's name on the tailnet, e.g. my-mac.my-tailnet.ts.net. It is empty when Tailscale is off or HTTPS is not enabled.
HOST="$("$TAILSCALE" status --json 2>/dev/null | python3 -c '
import json, sys
try:
    domains = json.load(sys.stdin).get("CertDomains") or []
except ValueError:
    domains = []
print(domains[0] if domains else "")' || true)"
if [[ -z "$HOST" ]]; then
  echo "Tailscale is not connected, or HTTPS certificates are off for your tailnet (admin console -> DNS -> HTTPS Certificates)." >&2
  exit 1
fi
URL="https://$HOST:$PORT"

# Stops this script's local server, whichever checkout started it (a worktree and the main checkout share the port, and each keeps
# its own pid file): the one in the pid file, and anything on the port that is one of ours (it has "ipa_downloads" in its command).
stop_server() {
  # A new send, or a stop, ends the timer that would have stopped it (not the timer's own stop).
  if [[ -z "${OTA_EXPIRED:-}" && -f "$EXPIRE_FILE" ]]; then
    kill "$(cat "$EXPIRE_FILE")" 2>/dev/null || true
    rm -f "$EXPIRE_FILE"
  fi
  if [[ -f "$PID_FILE" ]]; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    rm -f "$PID_FILE"
  fi
  local pid
  for pid in $(lsof -nP -tiTCP:"$LOCAL_PORT" -sTCP:LISTEN 2>/dev/null || true); do
    if ps -o command= -p "$pid" 2>/dev/null | grep -q ipa_downloads; then kill "$pid" 2>/dev/null || true; fi
  done
  sleep 0.3
}

case "$action" in
  stop)
    "$TAILSCALE" serve --https="$PORT" off || true
    stop_server
    [[ -z "${OTA_EXPIRED:-}" ]] || rm -f "$EXPIRE_FILE"
    echo "Stopped serving $URL."
    exit 0
    ;;
  status)
    "$TAILSCALE" serve status
    [[ -f "$OUT/latest.json" ]] && { echo; echo "Latest build:"; cat "$OUT/latest.json"; echo; echo "Open $URL on the iPhone."; }
    exit 0
    ;;
esac

source "$SCRIPT_DIR/version.sh"
source "$SCRIPT_DIR/quiet.sh"
source "$SCRIPT_DIR/local_signing.sh"
use_local_signing "$APPLE_DIR"

if [[ "${OTA_BUILD:-1}" != "0" ]]; then
  release_version_settings
  pm_version="${VERSION_SETTINGS[0]#PM_VERSION=}"
  build_number="${BETA_BUILD_NUMBER:-$(date -u +%y%m%d%H%M)}"

  # The same build `make install-iphone` makes (Debug, signed with your development profile, which has your registered devices),
  # in a folder of its own that is kept, so only what changed is compiled again (seconds, not an archive and an export). An IPA is
  # a zip of that app in a Payload folder. The sandbox push service matches this build, as it does an Xcode run.
  derived="$APPLE_DIR/build/ota-derived"
  run_quiet "Building the iPhone app (build $build_number)" xcodebuild \
    -project "$APPLE_DIR/PM.xcodeproj" -scheme PM -configuration Debug \
    -destination "generic/platform=iOS" -derivedDataPath "$derived" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    CURRENT_PROJECT_VERSION="$build_number" APS_ENVIRONMENT=development \
    ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} build

  app="$derived/Build/Products/Debug-iphoneos/PM.app"
  [[ -d "$app" ]] || { echo "Built app not found: $app" >&2; exit 1; }
  work="$(mktemp -d "$APPLE_DIR/build/ota-work.XXXXXX")"
  mkdir "$work/Payload"
  cp -R "$app" "$work/Payload/"
  (cd "$work" && /usr/bin/zip -qry PM.ipa Payload)
  ipa="$work/PM.ipa"
  bundle_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")"
  short_version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist")"

  # Replace the build in one step, so a phone that is installing never sees half of two builds.
  staging="$APPLE_DIR/build/ota-staging"
  rm -rf "$staging"
  mkdir -p "$staging"
  mv "$ipa" "$staging/PM-$build_number.ipa"
  rm -rf "$work"
  printf '{"version":"%s","build":"%s","short_version":"%s","bundle_id":"%s","built_at":"%s"}\n' \
    "$pm_version" "$build_number" "$short_version" "$bundle_id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$staging/latest.json"
  rm -rf "$OUT.old"
  [[ ! -d "$OUT" ]] || mv "$OUT" "$OUT.old"
  mv "$staging" "$OUT"
  rm -rf "$OUT.old"
fi

[[ -f "$OUT/latest.json" ]] || { echo "Nothing to serve in $OUT. Run without OTA_BUILD=0 first." >&2; exit 1; }

# The page and the manifest name this Mac and port, so they are written on every run, not only after a build.
read -r pm_version build_number short_version bundle_id < <(python3 -c '
import json, sys
d = json.load(open(sys.argv[1]))
print(d["version"], d["build"], d["short_version"], d["bundle_id"])' "$OUT/latest.json")
cat > "$OUT/manifest.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key><string>software-package</string>
          <key>url</key><string>$URL/PM-$build_number.ipa</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key><string>$bundle_id</string>
        <key>bundle-version</key><string>$short_version</string>
        <key>kind</key><string>software</string>
        <key>title</key><string>PM</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
PLIST
cat > "$OUT/index.html" <<HTML
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PM build</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.5 -apple-system, system-ui, sans-serif; margin: 0; padding: 48px 24px; text-align: center; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  p { margin: 0 0 24px; color: GrayText; }
  a.install { display: inline-block; padding: 14px 32px; border-radius: 12px; background: AccentColor; color: AccentColorText; font-weight: 600; text-decoration: none; }
</style>
</head>
<body>
<h1>PM $pm_version</h1>
<p>Build $build_number</p>
<a class="install" href="itms-services://?action=download-manifest&amp;url=$URL/manifest.plist">Install</a>
<p style="margin-top:24px;font-size:14px">Open this page in Safari.</p>
</body>
</html>
HTML

# A plain static server on this Mac only; Tailscale puts HTTPS in front of it. It is started afresh on every run (a briefly
# unavailable page is fine), so it is always this version of it. It also counts downloads of the IPA, which the app reads at
# /status.json to tell you the install has started once you tap Install on iOS's prompt.
mkdir -p "$APPLE_DIR/build"
stop_server
# (iOS wants the manifest served as XML, which http.server does not know for .plist.)
nohup python3 -c '
import functools, http.server, json, sys
downloads = {"ipa": 0}
class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".plist": "text/xml", ".ipa": "application/octet-stream"}
    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/status.json":
            body = json.dumps({"ipa_downloads": downloads["ipa"]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path.endswith(".ipa"):
            downloads["ipa"] += 1
        super().do_GET()
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[2])), functools.partial(Handler, directory=sys.argv[1])).serve_forever()
' "$OUT" "$LOCAL_PORT" >"$APPLE_DIR/build/ota-server.log" 2>&1 &
echo $! > "$PID_FILE"
sleep 1
kill -0 "$(cat "$PID_FILE")" 2>/dev/null || { echo "The local server did not start: something else is using port $LOCAL_PORT (set OTA_LOCAL_PORT to another). See build/ota-server.log." >&2; rm -f "$PID_FILE"; exit 1; }

# Tailnet only (serve, never funnel). Running it again with the same port replaces the earlier setting.
"$TAILSCALE" serve --bg --https="$PORT" "http://127.0.0.1:$LOCAL_PORT" >/dev/null

# It does not stay up: nobody needs the build for long, and it is on your tailnet for as long as it is served. A timer stops it
# after OTA_MINUTES (default 10; 0 never); the next send starts the time again, and `make send-iphone-stop` ends it sooner.
seconds="$(awk -v m="$MINUTES" 'BEGIN { printf "%d", m * 60 }')"
if [[ "$seconds" -gt 0 ]]; then
  export OTA_PORT="$PORT" OTA_LOCAL_PORT="$LOCAL_PORT"
  nohup bash -c 'sleep "$1"; OTA_EXPIRED=1 exec bash "$2" stop' _ "$seconds" "${BASH_SOURCE[0]}" >/dev/null 2>&1 &
  echo $! > "$EXPIRE_FILE"
  disown 2>/dev/null || true
fi
echo "Serving the build on your tailnet$([[ "$seconds" -gt 0 ]] && echo " for $MINUTES minutes")."
echo
echo "  Open $URL on the iPhone (Tailscale on) and tap Install."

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
    -d "{\"url\":\"$URL\",\"version\":\"$pm_version\",\"build\":\"$build_number\"}" 2>&1)" || { echo "Could not reach pm to send the notification: $reply" >&2; return 1; }
  python3 -c '
import json, sys
try:
    d = json.loads(sys.argv[1])
except ValueError:
    d = {}
print("Notification: " + str(d.get("push") or d.get("error") or sys.argv[1])[:200])' "$reply"
}
if [[ "${OTA_NOTIFY:-1}" != "0" ]]; then
  notify_phone || true
fi
