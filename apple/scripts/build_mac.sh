#!/usr/bin/env bash

# Builds the Debug app for the Mac (`make build-mac`, and `make run` after it). Signed with your team when PM/LocalSigning.xcconfig has one
# (so macOS keeps the permissions you gave it between builds), else unsigned as before.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/local_signing.sh"
use_local_signing "$APPLE_DIR"

SIGNING=(CODE_SIGNING_ALLOWED=NO)
if has_signing_team "$APPLE_DIR"; then
  SIGNING=(-allowProvisioningUpdates)
else
  echo "No DEVELOPMENT_TEAM in PM/LocalSigning.xcconfig: this build is unsigned, so macOS will ask for its permissions again after each build." >&2
fi

cd "$APPLE_DIR"
xcodebuild -project PM.xcodeproj -scheme PM -configuration Debug \
  -destination 'platform=macOS' -derivedDataPath build/macos "${SIGNING[@]}" build
