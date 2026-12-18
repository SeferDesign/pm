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
  local repo pattern='^[0-9]{4}\.(0[1-9]|1[0-2])\.[0-9]{3}$'
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

  local refs latest="" tag_commit="" head="" pm_version="${PM_VERSION:-}" dirty=""
  refs="$(git -C "$repo" ls-remote --tags origin '[0-9]*.[0-9]*.[0-9]*' 2>/dev/null || true)"
  if [[ -z "$refs" ]]; then
    # Offline: fall back to the tags this clone already has.
    refs="$(git -C "$repo" show-ref --tags -d 2>/dev/null | awk '{ print $1 "\t" $2 }' || true)"
  fi
  latest="$(printf '%s\n' "$refs" | awk -F'\t' '{ print $2 }' | sed -e 's|refs/tags/||' -e 's|\^{}$||' | { grep -E "$pattern" || true; } | sort -u | tail -n 1)"
  if [[ -n "$latest" ]]; then
    tag_commit="$(printf '%s\n' "$refs" | awk -F'\t' -v ref="refs/tags/$latest^{}" '$2 == ref { print $1 }')"
    [[ -n "$tag_commit" ]] || tag_commit="$(printf '%s\n' "$refs" | awk -F'\t' -v ref="refs/tags/$latest" '$2 == ref { print $1 }')"
  fi

  if [[ -z "$pm_version" ]]; then
    head="$(git -C "$repo" rev-parse HEAD 2>/dev/null || true)"
    [[ -z "$(git -C "$repo" status --porcelain --untracked-files=no 2>/dev/null)" ]] || dirty="yes"
    if [[ -n "$latest" && -n "$head" && "$head" == "$tag_commit" && -z "$dirty" ]]; then
      pm_version="$latest"
    elif [[ -n "$head" ]]; then
      pm_version="dev-$(git -C "$repo" rev-parse --short HEAD)"
    else
      pm_version="dev"
    fi
  fi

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
