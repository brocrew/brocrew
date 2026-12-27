import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ClaudeSessionHandle } from '../src/claude'
import { recordingClaudeRuntime } from './fake-claude-query'

/**
 * Claude Code takes the real path of the folder it starts in, and counts a file as inside only where
 * the path it was given lies in an open folder too. An agent is told its folder as the person chose
 * it, so without the second spelling "Allow for this conversation" did not reach the next file.
 */

let root: string
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'as-written-')))
  mkdirSync(join(root, 'real', 'project'), { recursive: true })
  symlinkSync(join(root, 'real'), join(root, 'home'), 'junction')
  vi.spyOn(ClaudeSessionHandle.prototype, 'noteAlwaysRulesFile').mockImplementation(() => {})
  vi.spyOn(ClaudeSessionHandle.prototype, 'launchLocalFiles').mockReturnValue([])
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

/** The folders Claude is launched with: started in `cwd`, or reopened from the folder it `noted`. */
async function openedFolders(cwd: string, noted?: string): Promise<unknown> {
  const { fq, runtime, options } = recordingClaudeRuntime()
  const context = { cwd, providerHome: root, tempFolder: join(root, 'tmp') }
  const handle =
    noted === undefined
      ? await runtime.start(context)
      : await runtime.resume(
          { provider: 'claude', sessionId: 'sess_link', cwd: noted, rotation: 0 },
          context,
        )
  await handle.close()
  fq.end()
  expect(options()?.cwd).toBe(noted ?? cwd)
  return options()?.additionalDirectories
}

it('a folder behind a link is open by the path it was given as well', async () => {
  const linked = join(root, 'home', 'project')
  expect(await openedFolders(linked)).toEqual([linked, join(root, 'tmp')])
  // Claude noted the real path at the start, and is reopened there.
  expect(await openedFolders(linked, join(root, 'real', 'project'))).toEqual([
    linked,
    join(root, 'tmp'),
  ])
})

it('a link that leads elsewhere by the time of a reopen opens nothing', async () => {
  const linked = join(root, 'home', 'project')
  const noted = join(root, 'real', 'project')
  mkdirSync(join(root, 'next', 'project'), { recursive: true })
  rmSync(join(root, 'home'), { recursive: true, force: true })
  symlinkSync(join(root, 'next'), join(root, 'home'), 'junction')
  expect(await openedFolders(linked, noted)).toEqual([join(root, 'tmp')])
})

it('a folder given by its real path is not named twice', async () => {
  const real = join(root, 'real', 'project')
  expect(await openedFolders(real)).toEqual([join(root, 'tmp')])
  expect(await openedFolders(real, real)).toEqual([join(root, 'tmp')])
})
