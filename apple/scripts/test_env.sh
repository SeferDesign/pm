#!/usr/bin/env bash

# Sourced by the scripts that build the app. `use_test_environment` reads TEST_ENV: with TEST_ENV=1 the build is the test build, a
# separate app ("PM Test", bundle id com.seferdesign.pm.test) that installs beside the live one and starts on the test API
# (`npm run local -- testenv start`, ports and token in the repository's build.env) instead of the live one. It shares nothing with the
# live app: not its sign-in, saved settings or ~/.pm/config.json (which is where `pm login` keeps the live server).
#
# It sets APP_NAME ("PM" or "PM Test", the app's name in its folder and Finder), TEST_SETTINGS (xcodebuild arguments; empty for the
# live app) and BUILD_SUFFIX ("" or "-test", for a folder of its own under build/ so the two builds never reuse each other's output).

use_test_environment() {
  APP_NAME="PM"
  BUILD_SUFFIX=""
  TEST_SETTINGS=()
  [[ "${TEST_ENV:-0}" == "1" ]] || return 0

  local build_env port token
  build_env="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/build.env"
  port="$(sed -n 's/^TEST_API_PORT=//p' "$build_env" 2>/dev/null | tail -n 1)"
  token="$(sed -n 's/^TEST_API_TOKEN=//p' "$build_env" 2>/dev/null | tail -n 1)"
  if [[ -z "$port" || -z "$token" ]]; then
    echo "TEST_API_PORT and TEST_API_TOKEN are not set in $build_env, so there is no test API to point the test build at." >&2
    return 1
  fi

  APP_NAME="PM Test"
  BUILD_SUFFIX="-test"
  TEST_SETTINGS=(
    PM_BUNDLE_SUFFIX=.test
    "PM_PRODUCT_NAME=PM Test"
    PM_ENVIRONMENT=test
    "PM_DEFAULT_SERVER=http://127.0.0.1:$port"
    "PM_DEFAULT_TOKEN=$token"
  )
  echo "Test build: \"PM Test\" (com.seferdesign.pm.test), talking to the test API at http://127.0.0.1:$port. The live app is not touched."
  if ! curl -fsS --max-time 2 "http://127.0.0.1:$port/health" >/dev/null 2>&1; then
    echo "The test API is not running. Start it with: npm run local -- testenv start" >&2
  fi
}
