#!/bin/bash
# Makes the app for the store and sends it to App Store Connect, where it shows up in TestFlight.
# Nobody outside the team gets it before you say so there. See docs/ios.md.
#   ATRIUM_APPLE_TEAM=ABCDE12345 ios/release.sh 1.0.0
# Signs with the Apple account in the settings of Xcode. With a key of App Store Connect instead:
#   ATRIUM_APPLE_API_KEY=/path/AuthKey_….p8 ATRIUM_APPLE_API_KEY_ID=… ATRIUM_APPLE_API_ISSUER=…
# With DRY=1 it makes the package and keeps it in ios/build.
set -euo pipefail
cd "$(dirname "$0")"

version="${1:-}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Which version? Such as: ios/release.sh 1.0.0" >&2; exit 2; }
[[ "${ATRIUM_APPLE_TEAM:-}" =~ ^[A-Z0-9]{10}$ ]] || { echo "Set ATRIUM_APPLE_TEAM to the ten characters of the team." >&2; exit 2; }
if [ -n "$(git status --porcelain -- .)" ]; then
  echo "There are changes in ios/ that are not committed." >&2
  exit 1
fi
# The store wants a higher number each time.
build="$(git rev-list --count HEAD)"

sign=(-allowProvisioningUpdates)
if [ -n "${ATRIUM_APPLE_API_KEY:-}" ]; then
  sign+=(-authenticationKeyPath "$ATRIUM_APPLE_API_KEY"
    -authenticationKeyID "$ATRIUM_APPLE_API_KEY_ID"
    -authenticationKeyIssuerID "$ATRIUM_APPLE_API_ISSUER")
fi

rm -rf build
mkdir build
xcodegen
xcodebuild archive -project Atrium.xcodeproj -scheme Atrium -destination "generic/platform=iOS" \
  -archivePath build/Atrium.xcarchive MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$build" "${sign[@]}"

cat > build/export.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$([ -n "${DRY:-}" ] && echo export || echo upload)</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$ATRIUM_APPLE_TEAM</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath build/Atrium.xcarchive -exportOptionsPlist build/export.plist \
  -exportPath build/out "${sign[@]}"
echo "Atrium $version ($build) is ready."
