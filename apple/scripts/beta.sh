#!/usr/bin/env bash
# Archives the app and uploads it to App Store Connect for TestFlight: scripts/beta.sh ios   (the Mac app is installed with `make install-mac`)
#
# Needs an App Store Connect API key, configured in the git-ignored .env.beta (see .env.beta.sample). The build number
# is a UTC timestamp, so every upload is higher than the last; BETA_BUILD_NUMBER overrides it (make beta sets one number
# for both platforms). BETA_UPLOAD=0 stops after exporting a signed build into build/beta/ instead of uploading it.
# Each run works in its own build/beta/<platform>-<build number> folder, so nothing is ever deleted.
set -euo pipefail

platform="${1:-}"
case "$platform" in
  ios) destination="generic/platform=iOS" ;;
  macos) destination="generic/platform=macOS" ;;
  *) echo "Usage: $0 ios|macos" >&2; exit 64 ;;
esac

# Xcode's export step shells out to rsync and fails ("Copy failed") when Homebrew's rsync 3.x shadows the system one.
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

config="$root/.env.beta"
if [[ ! -f "$config" ]]; then
  echo "Missing apple/.env.beta. Copy apple/.env.beta.sample to apple/.env.beta and fill it in." >&2
  exit 1
fi

# Read ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH without executing the file.
ASC_KEY_ID="" ASC_ISSUER_ID="" ASC_KEY_PATH=""
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
  if [[ "$line" =~ ^(ASC_KEY_ID|ASC_ISSUER_ID|ASC_KEY_PATH)=([^[:space:]]*)$ ]]; then
    printf -v "${BASH_REMATCH[1]}" '%s' "${BASH_REMATCH[2]}"
  else
    echo "Invalid .env.beta line: $line" >&2
    exit 1
  fi
done < "$config"

ASC_KEY_PATH="${ASC_KEY_PATH/#\~/$HOME}"
if [[ -z "$ASC_KEY_PATH" && -n "$ASC_KEY_ID" ]]; then
  ASC_KEY_PATH="$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8"
fi
for name in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH; do
  [[ -n "${!name}" ]] || { echo "$name is empty in .env.beta." >&2; exit 1; }
done
[[ -f "$ASC_KEY_PATH" ]] || { echo "No API key file at $ASC_KEY_PATH." >&2; exit 1; }

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/local_signing.sh"
use_local_signing "$(pwd)"
team="$(sed -nE 's/^DEVELOPMENT_TEAM[[:space:]]*=[[:space:]]*([A-Z0-9]+).*/\1/p' PM/LocalSigning.xcconfig Config/Base.xcconfig 2>/dev/null | head -1)"
[[ -n "$team" ]] || { echo "Set DEVELOPMENT_TEAM in apple/PM/LocalSigning.xcconfig." >&2; exit 1; }

source "$root/scripts/version.sh"
release_version_settings
build_number="${BETA_BUILD_NUMBER:-$(date -u +%y%m%d%H%M)}"
upload="${BETA_UPLOAD:-1}"
work="build/beta/$platform-$build_number"
mkdir -p "$work"

auth=(-allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")

if [[ "$upload" == "1" ]]; then
  export_destination="upload"
else
  export_destination="export"
fi
cat > "$work/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$export_destination</string>
  <key>teamID</key><string>$team</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST

echo "Archiving $platform, build $build_number..."
xcodebuild archive -project PM.xcodeproj -scheme PM -configuration Release \
  -destination "$destination" -archivePath "$work/PM.xcarchive" \
  CURRENT_PROJECT_VERSION="$build_number" ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} "${auth[@]}"

if [[ "$upload" == "1" ]]; then
  echo "Exporting and uploading to App Store Connect..."
else
  echo "Exporting (not uploading)..."
fi
xcodebuild -exportArchive -archivePath "$work/PM.xcarchive" -exportOptionsPlist "$work/ExportOptions.plist" \
  -exportPath "$work/export" "${auth[@]}"

if [[ "$upload" == "1" ]]; then
  echo "Uploaded $platform build $build_number. It appears in TestFlight once App Store Connect finishes processing it."
else
  echo "Exported to $work/export (build $build_number)."
fi
