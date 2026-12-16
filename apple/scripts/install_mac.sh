#!/usr/bin/env bash

# Builds the Release macOS app and installs it into /Applications (or DESTINATION_DIR), then opens it unless OPEN=0.
# Signed with your team if PM/LocalSigning.xcconfig sets DEVELOPMENT_TEAM, else ad hoc, which is enough to run on this Mac.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/version.sh"
source "$SCRIPT_DIR/quiet.sh"
source "$SCRIPT_DIR/local_signing.sh"
use_local_signing "$APPLE_DIR"
DESTINATION_DIR="${DESTINATION_DIR:-/Applications}"

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "xcodebuild is required but not found in PATH." >&2
  exit 1
fi
if [[ ! -d "$DESTINATION_DIR" ]]; then
  echo "Destination directory does not exist: $DESTINATION_DIR" >&2
  exit 1
fi

release_version_settings
# Incremental Swift compilation keeps -O but uses every core and only rebuilds what changed (about 4s after an edit, against
# 35s for whole-module). It gives up some cross-file inlining, which a local install does not need; `make beta` keeps whole-module.
SPEED=(SWIFT_COMPILATION_MODE=incremental)
SIGNING=(CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO)
if has_signing_team "$APPLE_DIR"; then
  SIGNING=(-allowProvisioningUpdates)
else
  echo "No DEVELOPMENT_TEAM in PM/LocalSigning.xcconfig: this install is signed ad hoc, so macOS will ask for its permissions again (Accessibility, microphone...) after each install." >&2
fi

run_quiet "Building PM (Release)" xcodebuild \
  -project "$APPLE_DIR/PM.xcodeproj" \
  -scheme PM \
  -configuration Release \
  -destination 'generic/platform=macOS' \
  -derivedDataPath "$APPLE_DIR/build/release" \
  ${SIGNING[@]+"${SIGNING[@]}"} \
  "${SPEED[@]}" \
  ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} \
  build

SOURCE_APP="$APPLE_DIR/build/release/Build/Products/Release/PM.app"
if [[ ! -d "$SOURCE_APP" ]]; then
  echo "Could not find the built app at $SOURCE_APP" >&2
  exit 1
fi

DEST_APP="$DESTINATION_DIR/PM.app"
# A running copy keeps the old binary open; quit it first so the new one launches. It is asked to quit, not killed, so a recording
# in progress asks first; if it stays running, the install stops here and the old copy is left alone.
"$SCRIPT_DIR/quit_mac.sh"
if [[ -w "$DESTINATION_DIR" ]]; then
  rm -rf "$DEST_APP"
  ditto "$SOURCE_APP" "$DEST_APP"
else
  sudo rm -rf "$DEST_APP"
  sudo ditto "$SOURCE_APP" "$DEST_APP"
fi
echo "Installed: $DEST_APP"

if [[ "${OPEN:-1}" == "1" ]]; then
  open "$DEST_APP"
fi
