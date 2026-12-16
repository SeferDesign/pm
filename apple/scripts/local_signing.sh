#!/usr/bin/env bash

# Sourced by the scripts that build the app. `use_local_signing` makes PM/LocalSigning.xcconfig (git-ignored: your team id and default
# server) available in a git worktree, where it does not exist because git does not copy ignored files: it links to the main checkout's,
# so a build from a worktree is signed with your team, as one from the main checkout is.
#
# That matters beyond the server address: macOS keeps the permissions you grant (Accessibility, to read a selection; the microphone;
# notifications) against the app's code signature. An ad hoc build is a new app to macOS every time it is built, so its permissions are
# lost on each install; one signed with your team keeps them.

use_local_signing() {
  local apple_dir="$1"
  local file="$apple_dir/PM/LocalSigning.xcconfig"
  [[ -e "$file" ]] && return 0
  local common main
  common="$(git -C "$apple_dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 0
  main="$(dirname "$common")/apple/PM/LocalSigning.xcconfig"
  [[ "$main" != "$file" && -f "$main" ]] || return 0
  ln -s "$main" "$file"
  echo "Signing with $main (this is a worktree)."
}

# Whether the build will be signed with a team (else it is ad hoc, and macOS forgets its permissions on each build).
has_signing_team() {
  grep -qs '^DEVELOPMENT_TEAM *= *[A-Z0-9]' "$1/PM/LocalSigning.xcconfig"
}
