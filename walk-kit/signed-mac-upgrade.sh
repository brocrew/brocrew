#!/usr/bin/env bash
set -euo pipefail
test "$GITHUB_ACTIONS" = true && test "$RUNNER_ENVIRONMENT" = github-hosted
image="$(find signed-download -type f -name 'BroCrew-0.2.106-arm64.dmg')"
application='/Applications/BroCrew.app'
old_version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$application/Contents/Info.plist")
test "$old_version" = 0.2.94
printf '%s\n' "$old_version" > out/installed-before-version.txt
shasum -a 256 "$image" | tee out/installer-sha256.txt
test "$(awk '{print $1}' out/installer-sha256.txt)" = "$SIGNED_SHA256"
quarantine="0083;$(printf %x "$(date +%s)");Safari;$(uuidgen)"
xattr -w com.apple.quarantine "$quarantine" "$image"
mount="$RUNNER_TEMP/signed-upgrade-mount"
mkdir -p "$mount"
trap 'hdiutil detach "$mount" >/dev/null 2>&1 || true' EXIT
hdiutil attach -readonly -mountpoint "$mount" "$image"
screencapture -x out/signed-upgrade-mounted.png

osascript - "$mount/BroCrew.app" <<'APPLESCRIPT' > out/signed-upgrade-finder-action.txt 2>&1 || true
on run argv
  set sourceApp to POSIX file (item 1 of argv) as alias
  tell application "Finder"
    activate
    reveal sourceApp
  end tell
  delay 1
  tell application "System Events" to tell process "Finder" to keystroke "c" using command down
  tell application "Finder" to open (POSIX file "/Applications" as alias)
  delay 1
  tell application "System Events" to tell process "Finder" to keystroke "v" using command down
end run
APPLESCRIPT
sleep 4
screencapture -x out/signed-upgrade-finder-prompt.png
osascript <<'APPLESCRIPT' > out/signed-upgrade-finder-prompt.txt 2>&1 || true
tell application "System Events" to tell process "Finder"
  repeat with oneWindow in windows
    set containers to {oneWindow}
    try
      set containers to containers & sheets of oneWindow
    end try
    repeat with oneContainer in containers
      set labels to ""
      try
        repeat with aLabel in static texts of oneContainer
          set labels to labels & (value of aLabel as text) & linefeed
        end repeat
      end try
      if labels contains "BroCrew" and (exists button "Replace" of oneContainer) then
        click button "Replace" of oneContainer
        return labels & "Button selected: Replace"
      else if labels contains "BroCrew" and class of oneContainer is sheet then
        return "Unrecognized Finder prompt:" & linefeed & labels
      end if
    end repeat
  end repeat
  return "The expected Finder Replace prompt was not available to System Events."
end tell
APPLESCRIPT
for attempt in {1..20}; do
  version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$application/Contents/Info.plist" 2>/dev/null || true)
  if [ "$version" = 0.2.106 ]; then
    if codesign --verify --deep --strict "$application" >/dev/null 2>&1; then break; fi
  fi
  sleep 2
done
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$application/Contents/Info.plist")
if [ "$version" != 0.2.106 ]; then
  screencapture -x out/signed-upgrade-replace-unavailable.png
  if grep -q 'Unrecognized Finder prompt' out/signed-upgrade-finder-prompt.txt; then
    cat out/signed-upgrade-finder-prompt.txt >&2
    exit 1
  fi
  printf 'Finder did not complete Replace. The hosted upgrade used a filesystem replacement of the application.\n' > out/signed-upgrade-install-method.txt
  mv "$application" "$RUNNER_TEMP/confirmed-public-0.2.94.app"
  ditto "$mount/BroCrew.app" "$application"
else
  printf 'Finder copied the signed app over the old application.\n' > out/signed-upgrade-install-method.txt
fi
if ! xattr -p com.apple.quarantine "$application" > /dev/null 2>&1; then
  xattr -r -w com.apple.quarantine "$quarantine" "$application"
fi
codesign --verify --deep --strict --verbose=2 "$application" 2>&1 | tee out/signed-app-signature.txt
xcrun stapler validate "$application" | tee out/signed-app-stapler.txt
hdiutil detach "$mount"
trap - EXIT

fixture_home="$RUNNER_TEMP/fictional-walk-home"
workspace="$fixture_home/Library/Application Support/@brobot2/desktop"
open "$application" --env "HOME=$fixture_home" --env "CFFIXED_USER_HOME=$fixture_home" \
  --env BROCREW_SKIP_UPDATE_CHECK=1 --env NODE_USE_ENV_PROXY=1 \
  --env "NODE_EXTRA_CA_CERTS=$PWD/certs/ca.pem" --env "SSL_CERT_FILE=$PWD/certs/ca.pem" \
  --env HTTPS_PROXY=http://127.0.0.1:8765 --env HTTP_PROXY=http://127.0.0.1:8765 \
  --env NO_PROXY=127.0.0.1,localhost --args --remote-debugging-port=9222 --use-mock-keychain \
  "--user-data-dir=$workspace" > out/signed-upgrade-open.txt 2>&1 &
sleep 12
screencapture -x out/signed-upgrade-first-native.png
osascript walk-kit/mac-first-open-dialog.applescript open-known-download > out/signed-upgrade-launch-prompt.txt 2>&1 || true
sleep 4
screencapture -x out/signed-upgrade-after-prompt-native.png
node walk-kit/signed-upgrade.mjs verify
spctl -a -vv -t exec "$application" 2>&1 | tee out/signed-app-gatekeeper.txt
