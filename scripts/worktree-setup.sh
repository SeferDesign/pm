#!/usr/bin/env bash
# Brings the git-ignored files a build needs into a new worktree (T3 runs this on worktree create, see t3.json).
# Safe to run by hand and to run again: it never overwrites anything already there.
# `--links` brings only the secrets and local settings (instant); the Apple scripts use it when apple/.env is missing,
# because T3 does not always run this script for a worktree an agent creates.
set -euo pipefail

here=$(git rev-parse --show-toplevel)
# The first entry of `git worktree list` is always the main checkout, wherever this worktree lives.
main=$(git worktree list --porcelain | awk '/^worktree /{print substr($0, 10); exit}')
[ "$here" != "$main" ] || { echo "This is the main checkout: nothing to bring."; exit 0; }

# Secrets and local settings: symlinked, so editing .env in the main checkout reaches every worktree.
link=(
  .env
  apple/.env
  apple/.env.beta.sample
  apple/PM/LocalSigning.xcconfig
  docker/certs
)
# Dependencies and build output: copy-on-write clones (instant and free on APFS), so each worktree can change them.
clone=(
  node_modules
  cdk/node_modules
  cli/target
)

for f in "${link[@]}"; do
  if [ -e "$main/$f" ] && [ ! -e "$here/$f" ]; then
    mkdir -p "$here/$(dirname "$f")"
    ln -s "$main/$f" "$here/$f"
    echo "linked $f"
  fi
done

[ "${1:-}" != "--links" ] || exit 0

for f in "${clone[@]}"; do
  if [ -d "$main/$f" ] && [ ! -e "$here/$f" ]; then
    mkdir -p "$here/$(dirname "$f")"
    # /bin/cp is BSD cp, which has -c (clone). A GNU cp earlier on PATH (Homebrew coreutils) rejects it.
    /bin/cp -cR "$main/$f" "$here/$f" 2>/dev/null || /bin/cp -R "$main/$f" "$here/$f"
    echo "cloned $f"
  fi
done
