#!/usr/bin/env bash

# Works out the version to stamp on a build, the way cli/install.sh does for `pm`, and leaves xcodebuild arguments in
# VERSION_SETTINGS (an array; empty means "keep the project's dev defaults").
#
# Releases are tagged YYYY.MM.NNN (see docs/operations.md). A checkout that is exactly the newest release reports that number;
# anything else (a branch, uncommitted changes, no tags yet) reports dev-<commit>, like a manual deploy. Apple's own version
# field (MARKETING_VERSION) only takes plain integers, so it gets 2026.12.1; the app shows the exact number from PM_VERSION.
# PM_VERSION in the environment overrides everything. A dev build also gets PM_BRANCH, the branch it was made from.
# BRANCH_SETTINGS: the xcodebuild argument naming the checkout's branch (empty on a detached HEAD). Builds that do not work out a version
# (`make run`, the simulator) use it on its own, so they say which branch they came from too.
branch_settings() {
  BRANCH_SETTINGS=()
  local branch
  branch="$(git -C "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)" branch --show-current 2>/dev/null || true)"
  [[ -z "$branch" ]] || BRANCH_SETTINGS=("PM_BRANCH=$branch")
}

release_version_settings() {
  VERSION_SETTINGS=()
  local repo
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

  local helper="$HOME/.sdc-update/bin/sdc-update" latest pm_version="${PM_VERSION:-}"
  # The version and the newest release are sdc-update's (SeferDesign/app-utils), the same for every app. Without it, a dev build.
  [[ -n "$pm_version" ]] || pm_version="$("$helper" version "$repo" 2>/dev/null)" || pm_version="dev"
  latest="$("$helper" version "$repo" --latest 2>/dev/null)" || latest=""

  VERSION_SETTINGS=("PM_VERSION=$pm_version")
  # A development build also names its branch (a worktree's, say), so the sidebar says which build is running. Added after PM_VERSION,
  # which callers read as the first entry.
  if [[ "$pm_version" == dev || "$pm_version" == dev-* ]]; then
    branch_settings
    VERSION_SETTINGS+=(${BRANCH_SETTINGS[@]+"${BRANCH_SETTINGS[@]}"})
  fi
  # The newest release, as Apple's version: 2026.12.001 -> 2026.12.1 (never lower than an earlier upload).
  if [[ "$pm_version" =~ ^([0-9]{4})\.([0-9]{2})\.([0-9]{3})$ ]]; then
    VERSION_SETTINGS+=("MARKETING_VERSION=${BASH_REMATCH[1]}.$((10#${BASH_REMATCH[2]})).$((10#${BASH_REMATCH[3]}))")
  elif [[ -n "$latest" && "$latest" =~ ^([0-9]{4})\.([0-9]{2})\.([0-9]{3})$ ]]; then
    VERSION_SETTINGS+=("MARKETING_VERSION=${BASH_REMATCH[1]}.$((10#${BASH_REMATCH[2]})).$((10#${BASH_REMATCH[3]}))")
  fi
  echo "Version: $pm_version (${VERSION_SETTINGS[*]:1})"
}
