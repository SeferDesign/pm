#!/usr/bin/env bash

# Builds the Debug app for the Mac (`make build-mac`, and `make run` after it). Signed with your team when PM/LocalSigning.xcconfig has one
# (so macOS keeps the permissions you gave it between builds), else unsigned as before. TEST_ENV=1 builds the test build, "PM Test"
# (scripts/test_env.sh), in a folder of its own: build/macos-test.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/local_signing.sh"
source "$SCRIPT_DIR/test_env.sh"
source "$SCRIPT_DIR/version.sh"
use_local_signing "$APPLE_DIR"
use_test_environment
branch_settings

SIGNING=(CODE_SIGNING_ALLOWED=NO)
if has_signing_team "$APPLE_DIR"; then
  SIGNING=(-allowProvisioningUpdates)
else
  echo "No DEVELOPMENT_TEAM in PM/LocalSigning.xcconfig: this build is unsigned, so macOS will ask for its permissions again after each build." >&2
fi

cd "$APPLE_DIR"
xcodebuild -project PM.xcodeproj -scheme PM -configuration Debug \
  -destination 'platform=macOS' -derivedDataPath "build/macos$BUILD_SUFFIX" "${SIGNING[@]}" ${TEST_SETTINGS[@]+"${TEST_SETTINGS[@]}"} ${BRANCH_SETTINGS[@]+"${BRANCH_SETTINGS[@]}"} build
