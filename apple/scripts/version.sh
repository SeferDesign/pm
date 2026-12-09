#!/usr/bin/env bash

# The release this build belongs to (YYYY.MM.DD-<short commit>, or "dev" outside a git checkout), as an xcodebuild setting.
release_version_settings() {
  local commit
  commit="$(git -C "$APPLE_DIR" rev-parse --short HEAD 2>/dev/null || true)"
  if [[ -n "$commit" ]]; then
    VERSION_SETTINGS=("PM_VERSION=$(date +%Y.%m.%d)-$commit")
  else
    VERSION_SETTINGS=("PM_VERSION=$(date +%Y.%m.%d)")
  fi
}
