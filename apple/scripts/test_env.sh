#!/usr/bin/env bash

# Sourced by the scripts that build the app. `use_test_environment` reads TEST_ENV: with TEST_ENV=1 the build is the test build, a
# separate app ("PM Test", bundle id com.seferdesign.pm.test) that installs beside the live one and starts on the local stack
# (`npm run restart`, http://127.0.0.1:9101) whatever server your LocalSigning.xcconfig or `pm login` names. It shares nothing with the
# live app: not its sign-in, saved settings or ~/.pm/config.json (which is where `pm login` keeps the live server).
#
# It sets APP_NAME ("PM" or "PM Test", the app's name in its folder and Finder), TEST_SETTINGS (xcodebuild arguments; empty for the
# live app) and BUILD_SUFFIX ("" or "-test", for a folder of its own under build/ so the two builds never reuse each other's output).

use_test_environment() {
  APP_NAME="PM"
  BUILD_SUFFIX=""
  TEST_SETTINGS=()
  [[ "${TEST_ENV:-0}" == "1" ]] || return 0

  local server="http://127.0.0.1:9101"
  APP_NAME="PM Test"
  BUILD_SUFFIX="-test"
  TEST_SETTINGS=(
    PM_BUNDLE_SUFFIX=.test
    "PM_PRODUCT_NAME=PM Test"
    PM_ENVIRONMENT=test
    PM_APP_ICON=IconTest
    "PM_DEFAULT_SERVER=$server"
  )
  echo "Test build: \"PM Test\" (com.seferdesign.pm.test), on the local stack at $server. The live app is not touched."
  if ! curl -fsS --max-time 2 "$server/health" >/dev/null 2>&1; then
    echo "The local stack is not running. Start it with: npm run restart" >&2
  fi
}
