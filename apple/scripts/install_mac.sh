#!/usr/bin/env bash

# Builds the Release macOS app and installs it into /Applications (or DESTINATION_DIR), then opens it unless OPEN=0.
# Signed with your team if PM/LocalSigning.xcconfig sets DEVELOPMENT_TEAM, else ad hoc, which is enough to run on this Mac.
# If the installed app already has exactly the version this would install, it says so and stops before building (FORCE=1 installs anyway).
# TEST_ENV=1 installs the test build instead, "PM Test.app" beside the live app, which starts on the test API (scripts/test_env.sh).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/version.sh"
source "$SCRIPT_DIR/quiet.sh"
source "$SCRIPT_DIR/local_signing.sh"
source "$SCRIPT_DIR/test_env.sh"
use_local_signing "$APPLE_DIR"
use_test_environment
DESTINATION_DIR="${DESTINATION_DIR:-/Applications}"

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "xcodebuild is required but not found in PATH." >&2
  exit 1
fi
if [[ ! -d "$DESTINATION_DIR" ]]; then
  echo "Destination directory does not exist: $DESTINATION_DIR" >&2
  exit 1
fi

# sdc-update (SeferDesign/app-utils) does the install itself, so the apps share one way of doing it.
HELPER="$HOME/.sdc-update/bin/sdc-update"
if ! grep -q ' replace ' <<<"$("$HELPER" 2>/dev/null || true)"; then
  echo "Installing needs a current sdc-update: run 'make install TEAM=<team id>' in app-utils." >&2
  exit 1
fi

release_version_settings

# sdc-update builds what "Update available" asks for from the checkout registered here. A worktree is left out, and so is the test build.
helper="$HOME/.sdc-update/bin/sdc-update"
if [[ -x "$helper" && -d "$APPLE_DIR/../.git" && "${TEST_ENV:-0}" != "1" ]]; then
  "$helper" register com.seferdesign.pm "$(cd "$APPLE_DIR/.." && pwd)" --make update-mac || true
fi

DEST_APP="$DESTINATION_DIR/$APP_NAME.app"
# A release tag or dev-<commit> names the commit, not uncommitted edits, so a dirty checkout never counts as the installed version.
INSTALLED_VERSION=""
[[ ! -f "$DEST_APP/Contents/Info.plist" ]] || INSTALLED_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :PMVersion' "$DEST_APP/Contents/Info.plist" 2>/dev/null || true)"
NEW_VERSION="${VERSION_SETTINGS[0]#PM_VERSION=}"
REPO_DIR="$(cd "$APPLE_DIR/.." && pwd)"
if [[ "${FORCE:-0}" != "1" && -n "$INSTALLED_VERSION" && "$INSTALLED_VERSION" == "$NEW_VERSION" && "$NEW_VERSION" != "dev" ]] \
  && [[ -z "$(git -C "$REPO_DIR" status --porcelain --untracked-files=no 2>/dev/null)" ]]; then
  echo "Skipped: $DEST_APP is already version $INSTALLED_VERSION, the same as this install. Nothing was built or replaced (FORCE=1 installs anyway)."
  exit 0
fi
if [[ -n "$INSTALLED_VERSION" ]]; then
  echo "Installed version: $INSTALLED_VERSION; installing: $NEW_VERSION"
fi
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
  -derivedDataPath "$APPLE_DIR/build/release$BUILD_SUFFIX" \
  ${SIGNING[@]+"${SIGNING[@]}"} \
  "${SPEED[@]}" \
  ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} \
  ${TEST_SETTINGS[@]+"${TEST_SETTINGS[@]}"} \
  build

SOURCE_APP="$APPLE_DIR/build/release$BUILD_SUFFIX/Build/Products/Release/$APP_NAME.app"
if [[ ! -d "$SOURCE_APP" ]]; then
  echo "Could not find the built app at $SOURCE_APP" >&2
  exit 1
fi

# Asks the installed copy to quit, replaces it and opens it. It is asked, not killed, so a recording in progress asks first (hence
# the long wait); if it stays running, the old copy is left alone.
OPENING=()
[[ "${OPEN:-1}" == "1" ]] || OPENING=(--no-open)
"$HELPER" replace "$SOURCE_APP" "$DEST_APP" --wait 120 ${OPENING[@]+"${OPENING[@]}"}
