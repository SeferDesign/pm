#!/usr/bin/env bash

# Builds the app, boots the configured simulator, installs and launches it.
# Usage: [SIMULATOR_ID=<UDID>] install_simulator.sh
#
# The simulator shares the Mac's /etc/hosts, so a local stack at https://api.pm.localhost resolves. Its certificate comes
# from mkcert, so the mkcert root CA is added to the simulator's keychain (once, and only if mkcert is installed).
# TEST_ENV=1 installs the test build, "PM Test" beside the live one, which starts on the test API (scripts/test_env.sh).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CONFIG_PATH="$APPLE_DIR/.env"
DERIVED_DATA="$APPLE_DIR/build/ios-simulator"

if [[ $# -gt 0 ]]; then
  echo "Usage: SIMULATOR_ID=<UDID> $(basename "$0")" >&2
  exit 1
fi

source "$SCRIPT_DIR/load_env.sh"
source "$SCRIPT_DIR/quiet.sh"
source "$SCRIPT_DIR/test_env.sh"
source "$SCRIPT_DIR/version.sh"
load_device_env "$CONFIG_PATH"
use_test_environment
branch_settings
DERIVED_DATA="$DERIVED_DATA$BUILD_SUFFIX"

if [[ ! "$SIMULATOR_ID" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]]; then
  echo "Set SIMULATOR_ID in apple/.env or on the command line using a UDID from 'make simulators'. Copy apple/.env.sample to apple/.env if needed." >&2
  exit 1
fi

for tool in xcodebuild xcrun xcode-select open; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "$tool is required but not found in PATH." >&2
    exit 1
  fi
done

DEVELOPER_DIRECTORY="${DEVELOPER_DIR:-$(xcode-select -p)}"
FRONTEND_APP=""
for candidate in \
  "$DEVELOPER_DIRECTORY/Applications/Simulator.app" \
  "$DEVELOPER_DIRECTORY/../Applications/Simulator.app" \
  "$DEVELOPER_DIRECTORY/../Applications/DeviceHub.app"; do
  if [[ -d "$candidate" ]]; then
    FRONTEND_APP="$candidate"
    break
  fi
done
if [[ -z "$FRONTEND_APP" ]]; then
  echo "Neither Simulator.app nor DeviceHub.app was found in the selected Xcode." >&2
  exit 1
fi

run_quiet "Building for simulator $SIMULATOR_ID" xcodebuild \
  -project "$APPLE_DIR/PM.xcodeproj" \
  -scheme PM \
  -configuration Debug \
  -destination "id=$SIMULATOR_ID" \
  -derivedDataPath "$DERIVED_DATA" \
  CODE_SIGNING_ALLOWED=YES \
  CODE_SIGN_IDENTITY=- \
  ${TEST_SETTINGS[@]+"${TEST_SETTINGS[@]}"} \
  ${BRANCH_SETTINGS[@]+"${BRANCH_SETTINGS[@]}"} \
  build

APP_PATH="$DERIVED_DATA/Build/Products/Debug-iphonesimulator/$APP_NAME.app"
if [[ ! -d "$APP_PATH" ]]; then
  echo "Built app not found: $APP_PATH" >&2
  exit 1
fi

if [[ "$FRONTEND_APP" == */Simulator.app ]]; then
  open -a "$FRONTEND_APP" --args -CurrentDeviceUDID "$SIMULATOR_ID"
else
  open -a "$FRONTEND_APP"
fi

run_quiet "Booting simulator" xcrun simctl bootstatus "$SIMULATOR_ID" -b

if command -v mkcert >/dev/null 2>&1 && [[ -f "$(mkcert -CAROOT)/rootCA.pem" ]]; then
  # So the local stack at https://api.pm.localhost is trusted.
  run_quiet "Trusting the mkcert root CA" xcrun simctl keychain "$SIMULATOR_ID" add-root-cert "$(mkcert -CAROOT)/rootCA.pem" || echo "The local stack will not be trusted in the simulator." >&2
fi

APP_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP_PATH/Info.plist")"
run_quiet "Installing and launching in the simulator" bash -c 'xcrun simctl install "$1" "$2" && xcrun simctl launch --terminate-running-process "$1" "$3"' _ "$SIMULATOR_ID" "$APP_PATH" "$APP_ID"
