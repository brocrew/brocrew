import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A short throwaway folder, by its real path, for a test that holds a real gate: a socket's name
 * has a native limit, so one under a temporary folder of any length may not fit, and a workspace
 * too long for its gate keeps it in the home of whoever runs the test. Still the test's own.
 * Windows gates are named pipes with no such limit, so there it is under the temporary folder.
 * Added to `removed` when given; otherwise the caller takes it away.
 */
export function aShortFolder(removed?: string[]): string {
  const made = realpathSync(
    mkdtempSync(process.platform === 'win32' ? join(tmpdir(), 'fictional-') : '/tmp/fictional-'),
  )
  removed?.push(made)
  return made
}
