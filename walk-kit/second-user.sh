#!/usr/bin/env bash
set -euo pipefail
umask 022
test "$GITHUB_ACTIONS" = true && test "$RUNNER_ENVIRONMENT" = github-hosted

short_name='brocrewtry'
full_name='BroCrew Try'
trial_home="/Users/$short_name"
state="$RUNNER_TEMP/usual-mac-account"
shared='/Users/Shared/BroCrew-0.2.106-trial.dmg'
download="$HOME/Downloads/BroCrew-0.2.106-trial.dmg"
photo() { screencapture -x "out/$1.png" || true; }
record() { printf '%s %s\n' "$(date -u '+%FT%TZ')" "$*" | tee -a out/second-user.txt; }
assert_absent() { ! id "$short_name" >/dev/null 2>&1 && test ! -e "$trial_home"; }
assert_absent
test ! -e "$shared" && test ! -e "$download"
mkdir -p "$HOME/Downloads" "$state/Preview" "$state/workspace" "$state/providers" "$state/plugins" out
printf 'Made-up Preview state\n' > "$state/Preview/state.txt"
printf 'Made-up garden workspace\n' > "$state/workspace/state.txt"
printf 'Made-up provider state\n' > "$state/providers/state.txt"
printf 'Made-up plugin state\n' > "$state/plugins/state.txt"
shasum -a 256 "$state/"*/state.txt > out/usual-account-before.txt
cp candidate/BroCrew-0.2.106-arm64.dmg "$download"
cp "$download" "$shared"
chmod 0644 "$shared"
open /Users/Shared
sleep 3
photo 01-shared-in-usual-account

open 'x-apple.systempreferences:com.apple.Users-Groups-Settings.extension'
sleep 6
photo 02-users-groups
osascript <<'APPLESCRIPT' > out/add-user-ui.txt 2>&1 || true
tell application "System Events"
  tell process "System Settings"
    set frontmost to true
    repeat with itemRef in (entire contents of window 1)
      try
        if role of itemRef is "AXButton" and description of itemRef contains "Add User" then
          click itemRef
          return "Pressed Add User in System Settings."
        end if
      end try
    end repeat
  end tell
end tell
APPLESCRIPT
if ! grep -q 'Pressed Add User' out/add-user-ui.txt; then
  "$RUNNER_TEMP/second-user-input" click out/02-users-groups.png 'Add User…' || true
fi
sleep 3
photo 03-add-user-prompt
"$RUNNER_TEMP/second-user-input" click out/03-add-user-prompt.png Cancel || true
record 'The ordinary runner admin password is unavailable. The hosted setup provisions the fresh Standard user with the system administrator tool after photographing the Add User path.'
trial_password="$(openssl rand -hex 14)"
created=0
cleanup() {
  if [ "$created" = 1 ]; then
    if test "$(stat -f %Su /dev/console)" = "$short_name"; then
      trial_uid="$(id -u "$short_name")"
      sudo launchctl bootout "gui/$trial_uid" || true
      sleep 3
    fi
    sudo sysadminctl -deleteUser "$short_name" 2>&1 | tee out/delete-standard-user.txt || true
    if assert_absent; then record 'The Standard user and its home are gone.'; fi
  fi
  if test -f "$shared" && test -f "$download"; then record 'The Shared disk image and Downloads copy both remain after removing the test user.'; fi
  shasum -a 256 -c out/usual-account-before.txt > out/usual-account-after.txt
}
trap cleanup EXIT
sudo sysadminctl -addUser "$short_name" -fullName "$full_name" -password "$trial_password" > out/add-standard-user.txt 2>&1
created=1
if id -Gn "$short_name" | tr ' ' '\n' | grep -qx admin; then
  echo 'The new account must be Standard.' >&2
  exit 1
fi
trial_uid="$(id -u "$short_name")"
sudo -u "$short_name" test -r "$shared"
sudo -u "$short_name" shasum -a 256 "$shared" > out/shared-dmg-read-as-standard.txt
record 'The Standard account can read the exact Shared disk image.'

# Enable the standard Sequoia menu extra in this disposable runner account.
open 'x-apple.systempreferences:com.apple.ControlCenter-Settings.extension'
sleep 4
photo 04-control-center-settings
sudo defaults write /Library/Preferences/.GlobalPreferences MultipleSessionEnabled -bool true
defaults write com.apple.controlcenter 'NSStatusItem VisibleCC UserSwitcher' -int 1
defaults -currentHost write com.apple.controlcenter UserSwitcher -int 2
killall ControlCenter || true
sleep 5
osascript <<'APPLESCRIPT' > out/switch-request.txt 2>&1 || true
tell application "System Events"
  tell process "ControlCenter"
    repeat with itemRef in menu bar items of menu bar 1
      try
        set words to (description of itemRef) as text
        if words contains "User" or words contains "Account" or words contains "runner" then
          click itemRef
          return "Opened the fast user switching menu."
        end if
      end try
    end repeat
    return "The fast user switching menu was unavailable to System Events."
  end tell
end tell
APPLESCRIPT
sleep 2
if ! grep -q 'Opened the fast user switching menu' out/switch-request.txt; then
  "$RUNNER_TEMP/second-user-input" switch-menu || true
fi
sleep 3
photo 04-user-switching-menu
if test -f out/04-user-switching-menu.png && "$RUNNER_TEMP/second-user-input" choose-user out/04-user-switching-menu.png "$full_name"; then
  sleep 6
  record "Console after selecting the trial user: $(stat -f %Su /dev/console)."
  photo 04-login-prompt
  if test -f out/04-login-prompt.png &&
      "$RUNNER_TEMP/second-user-input" see out/04-login-prompt.png "$full_name" &&
      ! "$RUNNER_TEMP/second-user-input" see out/04-login-prompt.png Unlock; then
    printf '%s\n' "$trial_password" | "$RUNNER_TEMP/second-user-input" type-login-password
  fi
fi
for attempt in {1..12}; do
  test "$(stat -f %Su /dev/console)" = "$short_name" && break
  sleep 3
done

if test "$(stat -f %Su /dev/console)" != "$short_name"; then
  record 'The hosted walk did not enter a second interactive desktop. I can check Shared access and the Desktop copy as the Standard account.'
fi
unset trial_password
sudo createhomedir -c -u "$short_name" > out/create-trial-home.txt 2>&1 || test -d "$trial_home"
sudo -u "$short_name" mkdir -p "$trial_home/Desktop" "$trial_home/.brocrew-trial-mount"
mount="$trial_home/.brocrew-trial-mount"
if test "$(stat -f %Su /dev/console)" = "$short_name"; then
  sudo launchctl asuser "$trial_uid" sudo -u "$short_name" open /Users/Shared
  sleep 3
  photo 05-shared-in-standard-account
fi
sudo -u "$short_name" hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$shared" > out/standard-dmg-attach.txt
sudo -u "$short_name" ditto "$mount/BroCrew.app" "$trial_home/Desktop/BroCrew.app"
sudo -u "$short_name" hdiutil detach "$mount" >> out/standard-dmg-attach.txt
sudo -u "$short_name" ls -ld "$trial_home/Desktop/BroCrew.app" > out/desktop-app-owner.txt
record 'The Standard account opened the disk image and copied BroCrew.app into its own Desktop.'
if test ! -r "$trial_home/Desktop/BroCrew.app/Contents/Info.plist"; then record 'The usual account cannot read the trial Desktop app through the trial home.'; fi
if test "$(stat -f %Su /dev/console)" != "$short_name"; then
  record 'First open and Providers in the second interactive session remain unverified.'
  exit 0
fi

bash walk-kit/start-fixture.sh walk-kit/first-hour.json
sudo cp certs/ca.pem "$trial_home/Desktop/stand-in-ca.pem"
sudo chmod 0644 "$trial_home/Desktop/stand-in-ca.pem"
sudo launchctl asuser "$trial_uid" sudo -u "$short_name" open "$trial_home/Desktop/BroCrew.app" \
  --env "HOME=$trial_home" --env BROCREW_SKIP_UPDATE_CHECK=1 --env NODE_USE_ENV_PROXY=1 \
  --env "NODE_EXTRA_CA_CERTS=$trial_home/Desktop/stand-in-ca.pem" \
  --env "SSL_CERT_FILE=$trial_home/Desktop/stand-in-ca.pem" \
  --env HTTPS_PROXY=http://127.0.0.1:8765 --env HTTP_PROXY=http://127.0.0.1:8765 \
  --env NO_PROXY=127.0.0.1,localhost --args --remote-debugging-port=9299
sleep 8
photo 06-first-open-native
node walk-kit/second-user.mjs 9299
sudo find "$trial_home/Library/Application Support" -maxdepth 4 -iname '*bro*' -print > out/trial-home-paths.txt
record 'The Desktop copy opened in the Standard user session and accepted the made-up provider key.'
