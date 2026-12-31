// When a sound player begins and ends, by its name only. On Windows the plugin plays through a PowerShell of its own; the app has others, without the media library.
import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
const players = process.platform === 'win32'
  ? () => [...spawnSync('tasklist', ['/M', 'PresentationCore*', '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout.matchAll(/^"powershell\.exe","(\d+)"/gim)].map((m) => m[1])
  : () => spawnSync('pgrep', ['-x', 'afplay'], { encoding: 'utf8' }).stdout.trim().split(/\s+/).filter(Boolean)
let was = ''; setInterval(() => { const now = players().join(','); if (now !== was) { appendFileSync(process.argv[2], `${JSON.stringify({ at: Date.now(), players: now ? now.split(',').length : 0 })}\n`); was = now } }, 25)
