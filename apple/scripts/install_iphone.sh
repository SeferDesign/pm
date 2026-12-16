#!/usr/bin/env bash

# Builds, installs and launches the app on a physical iPhone (DEVICE_ID from .env).
# DEVICE_ID may list several comma-separated identifiers; the app goes to each one, and a device that is
# unreachable (asleep, away) is reported without stopping the rest.
# When a phone cannot be reached or the install fails (not when the build fails), the build is sent over Tailscale instead
# (scripts/ota.sh): open the address it prints on the iPhone and tap Install. IPHONE_FALLBACK=0 turns that off.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CONFIG_PATH="$APPLE_DIR/.env"
DERIVED_DATA="$APPLE_DIR/build/iphone"

if [[ $# -gt 0 ]]; then
  echo "Usage: $(basename "$0")" >&2
  exit 1
fi

source "$SCRIPT_DIR/load_env.sh"
source "$SCRIPT_DIR/version.sh"
source "$SCRIPT_DIR/quiet.sh"
source "$SCRIPT_DIR/local_signing.sh"
use_local_signing "$APPLE_DIR"
load_device_env "$CONFIG_PATH"
release_version_settings

for tool in xcodebuild xcrun; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "$tool is required but not found in PATH." >&2
    exit 1
  fi
done

IDS=()
IFS=',' read -r -a IDS <<< "$DEVICE_ID"
if [[ ${#IDS[@]} -eq 0 || -z "${IDS[0]}" ]]; then
  echo "Set DEVICE_ID in apple/.env or on the command line using 'make devices' (comma-separate several). Copy apple/.env.sample to apple/.env if needed." >&2
  exit 1
fi
for id in "${IDS[@]}"; do
  if [[ ! "$id" =~ ^[[:xdigit:]-]+$ ]]; then
    echo "Invalid DEVICE_ID entry '$id'. Use identifiers from 'make devices', separated by commas." >&2
    exit 1
  fi
done

install_on() {
  local device="$1"

  if ! xcrun devicectl list devices 2>/dev/null | grep "$device" | grep -qE ' (available|connected)'; then
    echo "The iPhone ($device) is not reachable." >&2
    return 1
  fi

  if xcrun devicectl list devices 2>/dev/null | grep "$device" | grep -q 'no DDI'; then
    echo "The iPhone ($device) is still preparing for development (first connection). Keep it awake and try again in a minute or two." >&2
    return 1
  fi

  run_quiet "Building the iPhone app for $device" xcodebuild \
    -project "$APPLE_DIR/PM.xcodeproj" \
    -scheme PM \
    -configuration Debug \
    -destination "id=$device" \
    -derivedDataPath "$DERIVED_DATA" \
    -allowProvisioningUpdates \
    -allowProvisioningDeviceRegistration \
    ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} \
    build || return 2

  local app_path="$DERIVED_DATA/Build/Products/Debug-iphoneos/PM.app"
  if [[ ! -d "$app_path" ]]; then
    echo "Built app not found: $app_path" >&2
    return 2
  fi

  if ! run_quiet "Installing on $device" xcrun devicectl device install app --device "$device" "$app_path" 2>/dev/null; then
    sleep 2
    run_quiet "Installing on $device (second try)" xcrun devicectl device install app --device "$device" "$app_path" || return 1
  fi

  local app_id
  app_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app_path/Info.plist")"
  run_quiet "Launching on $device" xcrun devicectl device process launch --device "$device" "$app_id"
}

succeeded=()
failed=()
unreachable=0
for id in "${IDS[@]}"; do
  status=0
  install_on "$id" || status=$?
  if [[ $status -eq 0 ]]; then
    succeeded+=("$id")
  else
    failed+=("$id")
    [[ $status -eq 2 ]] || unreachable=1
  fi
done

echo "Installed on ${#succeeded[@]} of ${#IDS[@]} iPhone(s)."
if [[ ${#failed[@]} -gt 0 ]]; then
  echo "Failed: ${failed[*]}" >&2
  if [[ $unreachable -eq 1 && "${IPHONE_FALLBACK:-1}" != "0" ]]; then
    echo "Sending the build over Tailscale instead..." >&2
    bash "$SCRIPT_DIR/ota.sh" publish && exit 0
  fi
  exit 1
fi
