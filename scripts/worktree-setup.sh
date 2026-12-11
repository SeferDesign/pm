#!/usr/bin/env bash
# Brings the git-ignored files a build needs into a new worktree (T3 runs this on worktree create, see t3.json).
# Safe to run by hand and to run again: it never overwrites anything already there.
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

for f in "${clone[@]}"; do
  if [ -d "$main/$f" ] && [ ! -e "$here/$f" ]; then
    mkdir -p "$here/$(dirname "$f")"
    cp -cR "$main/$f" "$here/$f" 2>/dev/null || cp -R "$main/$f" "$here/$f"
    echo "cloned $f"
  fi
done
