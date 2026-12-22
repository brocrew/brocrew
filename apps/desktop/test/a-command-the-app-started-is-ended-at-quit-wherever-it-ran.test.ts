import { alive } from '../../../packages/runtime/test/helpers/process-alive'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { processesBelowThisApp, stopOrphanedCommands } from '../src/main/command-cleanup'

/**
 * # A command an agent ran is ended at Quit, whichever folder it ran in
 *
 * A Quit once left an agent's shell and its `sleep 140` running: the provider was stopped, the
 * shell sat in its own process group with parent 1, and the sweep only looked at folders inside
 * `worker-output`. The conversation's own folder is anywhere, so the sweep now also ends what was
 * running under this app before its sessions closed. That needs only `ps`; a machine without `lsof`
 * (a slim Linux, for one) still ends it.
 */
it.skipIf(process.platform === 'win32').each(['with lsof', 'where lsof is missing'] as const)(
  'ends an orphaned command that was under the app before quit, and leaves other orphans alone (%s)',
  async (lsof) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'quit-leak-')))
    // Only `ps` on the path, so the folder listing's `lsof` cannot be found.
    const onlyPs = join(root, 'only-ps')
    mkdirSync(onlyPs)
    const ps = execFileSync('sh', ['-c', 'command -v ps'], { encoding: 'utf8' }).trim()
    symlinkSync(ps, join(onlyPs, 'ps'))
    const path = process.env['PATH']
    const sweep = async (under: ReadonlyMap<number, string>) => {
      if (lsof === 'where lsof is missing') process.env['PATH'] = onlyPs
      try {
        await stopOrphanedCommands(root, under)
      } finally {
        process.env['PATH'] = path
      }
    }
    const projectFolder = join(root, 'a-project')
    mkdirSync(join(root, 'worker-output'))
    mkdirSync(projectFolder)
    const launch = (folder: string, shell: string) =>
      spawn(
        process.execPath,
        [
          '-e',
          `
      const { spawn } = require('node:child_process')
      const child = spawn('sh', ['-c', ${JSON.stringify(shell)}], { detached: true, stdio: 'ignore' })
      console.log(child.pid)
      setInterval(() => {}, 1000)
    `,
        ],
        { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'] },
      )
    // An agent's provider with a shell and its command under it, in a folder the sweep never lists.
    const provider = launch(projectFolder, '/usr/bin/tail -f /dev/null & wait')
    // A command nobody asked this app to end: an orphan that was never under it.
    const stranger = spawn('/usr/bin/tail', ['-f', '/dev/null'], {
      cwd: projectFolder,
      stdio: 'ignore',
      detached: true,
    })
    stranger.unref()
    const providerExit = once(provider, 'exit')
    let shell: number | undefined
    try {
      const [chunk] = await once(provider.stdout!, 'data')
      shell = Number(String(chunk).trim())
      const under = await processesBelowThisApp()
      expect(under.has(shell)).toBe(true)
      const sameNumberOtherProgram = new Map(under).set(shell, 'not-the-same-program')
      // The provider is stopped in a way that leaves the shell behind, as the Quit did.
      provider.kill('SIGKILL')
      await providerExit
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(
        Number(
          execFileSync('ps', ['-o', 'ppid=', '-p', String(shell)], { encoding: 'utf8' }).trim(),
        ),
      ).toBe(1)
      expect(alive(shell)).toBe(true)

      await sweep(sameNumberOtherProgram)
      expect(alive(shell)).toBe(true)
      await sweep(under)

      expect(alive(shell)).toBe(false)
      expect(alive(stranger.pid!)).toBe(true)
    } finally {
      if (shell !== undefined && alive(shell)) process.kill(shell, 'SIGKILL')
      if (alive(stranger.pid!)) process.kill(stranger.pid!, 'SIGKILL')
      provider.kill('SIGKILL')
      rmSync(root, { recursive: true, force: true })
    }
  },
  20_000,
)
