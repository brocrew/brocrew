import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach } from 'vitest'
import { readSessionInstructions } from '../../src/main/runtime/instructions'

/**
 * The scratch root, home, cwd and provider home the instructions tests read, and the readers over
 * them, split from `instructions.test.ts` (1,721 lines). Each file calls `installInstructionsFixture()` once.
 */
export let root: string
export let home: string
export let cwd: string
export let providerHome: string

/**
 * ⚠️ **The panel's half of one read** (332). `readSessionInstructions` returns the launch fact
 * beside it now; every assertion below this line predates that and is about the list, so the helper
 * unwraps and {@link readLaunch} is the one that looks at the other half.
 */
export const read = (over: Partial<Parameters<typeof readSessionInstructions>[0]> = {}) =>
  readSessionInstructions({ provider: 'claude', cwd, providerHome, home, ...over }).instructions

/** The whole read — the list AND the launch fact (332). */
export const readLaunch = (over: Partial<Parameters<typeof readSessionInstructions>[0]> = {}) =>
  readSessionInstructions({ provider: 'claude', cwd, providerHome, home, ...over })

export const write = (path: string, text: string): string => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
  return path
}

/** Change the leaf's spelling while preserving every ancestor and child segment. */
export const alternateCaseLeaf = (path: string): string =>
  join(
    dirname(path),
    basename(path).replace(/[A-Za-z]/, (letter) =>
      letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase(),
    ),
  )

/** The hooks every split file needs, registered by its own call. */
export function installInstructionsFixture(): void {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brobot2-instructions-'))
    // A home that is NOT an ancestor of the cwd, so the walk's boundary is exercised deliberately
    // rather than by whatever the machine's real layout happens to be.
    home = join(root, 'home')
    cwd = join(root, 'work', 'repo', 'child')
    providerHome = join(root, 'provider-homes', 'default', 'default', 'claude')
    mkdirSync(home, { recursive: true })
    mkdirSync(cwd, { recursive: true })
    mkdirSync(providerHome, { recursive: true })
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })
}
