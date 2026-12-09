#!/usr/bin/env bash

# Runs the unit tests in the configured iOS simulator (SIMULATOR_ID from apple/.env, or in the environment).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/load_env.sh"
load_device_env "$APPLE_DIR/.env"

if [[ ! "$SIMULATOR_ID" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]]; then
  echo "Set SIMULATOR_ID in apple/.env or on the command line using a UDID from 'make simulators'." >&2
  exit 1
fi

xcodebuild test -project "$APPLE_DIR/PM.xcodeproj" -scheme PM -configuration Debug \
  -destination "id=$SIMULATOR_ID" -derivedDataPath "$APPLE_DIR/build/ios-simulator" CODE_SIGNING_ALLOWED=NO
