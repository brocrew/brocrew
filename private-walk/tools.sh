#!/bin/bash
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 9
T="$RUNNER_TEMP"
if [ "$RUNNER_OS" = Windows ]; then T="$(cygpath -u "$T")"; fi
npm install --prefix private-walk --no-audit --no-fund playwright-core@1.56.1 @anthropic-ai/claude-code@2.1.358
node private-walk/node_modules/playwright-core/cli.js install chromium
cli=$(find private-walk/node_modules/@anthropic-ai -type f \( -name claude -o -name claude.exe \) -size +10M -print -quit)
test -x "$cli"
if [ "$RUNNER_OS" = Windows ]; then
  cli="$(cygpath -aw "$cli")"
else
  cli="$PWD/$cli"
fi
printf 'CLAUDE_EXE=%s\n' "$cli" >> "$GITHUB_ENV"
(
  cd plugin-source
  python3 -c 'from pathlib import Path; p = Path("plugins/elevenlabs/src/elevenlabs.ts"); s = p.read_text(); assert "https://api.elevenlabs.io" in s; p.write_text(s.replace("https://api.elevenlabs.io", "http://127.0.0.1:8777"))'
  npm ci --prefix plugins/elevenlabs --ignore-scripts --no-audit --no-fund
  node scripts/build-plugin-release.mjs elevenlabs "$T/speech-package"
)
platform=darwin
if [ "$RUNNER_OS" = Windows ]; then platform=win32; fi
python3 private-walk/folder.py "$T/speech-package" "$T/walk-plugins" "$platform"
if ! command -v ffmpeg >/dev/null; then
  if [ "$RUNNER_OS" = macOS ]; then brew install ffmpeg
  else choco install ffmpeg -y --no-progress; export PATH="/c/ProgramData/chocolatey/bin:$PATH"; fi
fi
ffmpeg -v error -f lavfi -i 'anullsrc=r=44100:cl=mono' -t 32 -c:a libmp3lame -b:a 96k "$T/voice.mp3"
