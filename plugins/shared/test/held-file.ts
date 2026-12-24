import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOLD = `$held = [IO.File]::Open($env:HELD_FILE, 'Open', 'Read', 'ReadWrite')
[IO.File]::WriteAllText($env:HELD_SAID, '')
[Threading.Thread]::Sleep(600)
$held.Close()`

/**
 * Windows only: another program holds `path` open for a moment, as a virus scanner or an indexer
 * does, so it can be read but neither renamed nor removed. Returns once it is held; it lets go by
 * itself, even while this process waits without handling events. A thread's own sleep, because
 * Start-Sleep held the file twice as long as asked on a busy machine. With twice as many busy
 * programs as processors, PowerShell alone took 19 to 20 s to begin (measured on hosted Windows).
 */
export function holdBriefly(path: string): void {
  const said = join(tmpdir(), `held-${randomUUID()}`)
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', HOLD], {
    env: { ...process.env, HELD_FILE: path, HELD_SAID: said },
    stdio: 'ignore',
    windowsHide: true,
  })
  const wait = new Int32Array(new SharedArrayBuffer(4))
  for (const until = Date.now() + 60_000; !existsSync(said);) {
    if (Date.now() > until) throw new Error(`${path}: the other program never held it`)
    Atomics.wait(wait, 0, 0, 10)
  }
}
