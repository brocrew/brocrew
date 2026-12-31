#!/bin/bash
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 9
T="$RUNNER_TEMP"
if [ "$RUNNER_OS" = Windows ]; then T="$(cygpath -u "$T")"; fi
mkdir -p "$T/evidence"
printf 'Requested product %s %s\nBaseline %s %s\n' "$PRODUCT" "$PRODUCT_TREE" "$BASE" "$BASE_TREE" > "$T/evidence/pins.txt"

unpack_mac() {
  local label=$1 location="$T/$1" mount="$T/$1-mount"
  local apps=("$location"/*.app) disk=("$location"/*.dmg) archives=("$location"/*.tgz)
  if [[ -f "${disk[0]}" ]]; then
    [[ ${#disk[@]} = 1 ]]
    mkdir "$mount"
    hdiutil attach "${disk[0]}" -readonly -nobrowse -mountpoint "$mount" > "$T/evidence/$label-mount.txt"
    trap 'hdiutil detach "$mount" >/dev/null || true' RETURN
    /usr/bin/ditto "$mount/BroCrew.app" "$location/BroCrew.app"
    trap - RETURN
    hdiutil detach "$mount" >> "$T/evidence/$label-mount.txt"
  elif [[ -f "${archives[0]}" ]]; then
    [[ ${#archives[@]} = 1 ]]
    tar -xzf "${archives[0]}" -C "$location"
  fi
  apps=("$location"/*.app)
  [[ ${#apps[@]} = 1 && -d "${apps[0]}" ]]
  codesign -dv --verbose=2 "${apps[0]}" > "$T/evidence/$label-signature.txt" 2>&1 ||
    grep -q 'code object is not signed at all' "$T/evidence/$label-signature.txt"
  if grep -q '^Signature=' "$T/evidence/$label-signature.txt"; then
    grep -qx 'Signature=adhoc' "$T/evidence/$label-signature.txt"
  else
    ! grep -q '^Authority=' "$T/evidence/$label-signature.txt"
  fi
  test -x "${apps[0]}/Contents/MacOS/BroCrew"
  printf '%s\n' "${apps[0]}/Contents/MacOS/BroCrew"
}

unpack_windows() {
  local label=$1 location="$T/$1" executable
  local archives=("$location"/*.tgz)
  if [[ -f "${archives[0]}" ]]; then
    [[ ${#archives[@]} = 1 ]]
    tar -xzf - -C "$location" < "${archives[0]}"
  fi
  executable=$(find "$location" -name BroCrew.exe -type f -print -quit)
  test -f "$executable"
  WALK_CANDIDATE="$(cygpath -w "$executable")" powershell -NoProfile -NonInteractive -Command \
    'if ((Get-AuthenticodeSignature -FilePath $env:WALK_CANDIDATE).Status -ne "NotSigned") { exit 9 }'
  cygpath -w "$executable"
}

for label in product baseline; do
  package="$T/$label"
  if [[ -f "$package/sha256.txt" ]]; then
    if [ "$RUNNER_OS" = Windows ]; then (cd "$package" && sha256sum -c sha256.txt)
    else (cd "$package" && shasum -a 256 -c sha256.txt); fi
  fi
  if [[ -f "$package/source.txt" ]]; then
    expected=$PRODUCT
    if [[ "$label" = baseline ]]; then expected=$BASE; fi
    test "$(awk 'NR == 1 { sub(/\r$/, ""); print $1 }' "$package/source.txt")" = "$expected"
  fi
  if [[ "$label" = product ]]; then key=APP_EXE; else key=BASE_EXE; fi
  if [ "$RUNNER_OS" = Windows ]; then executable=$(unpack_windows "$label"); else executable=$(unpack_mac "$label"); fi
  printf '%s=%s\n' "$key" "$executable" >> "$GITHUB_ENV"
done
