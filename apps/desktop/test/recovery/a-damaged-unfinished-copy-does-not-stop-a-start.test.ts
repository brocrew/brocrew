import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { captureCheckpoint, isIntact, listCheckpoints } from '../../src/main/recovery/checkpoint'
import { type CoordinatorDeps, inspect } from '../../src/main/recovery/coordinator'
import { COPY_FILE, checkpointDir, workspaceIdFile } from '../../src/main/recovery/layout'
import { checkTheCopyHere } from '../helpers/check-the-copy-here'
import { THIS_BUILD, THIS_VERSION, checkOf, makeRecoveryFixture } from './lib/recovery-fixture'
import { aBuildWithOneMoreMigration } from './lib/seat-b-folders'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function aRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'brocrew-recovery-'))
  roots.push(root)
  return root
}

const DAMAGES = {
  // Its compressed file loses its tail on disk.
  'whose file was cut short': (userData: string, id: string) =>
    truncate(join(checkpointDir(userData, id), COPY_FILE), 10),
  // The workspace's id changes, so the capture's record names another workspace.
  'that names another workspace': (userData: string) =>
    writeFile(workspaceIdFile(userData), `${randomUUID()}\n`),
}
const damages = Object.keys(DAMAGES) as (keyof typeof DAMAGES)[]

/** A workspace this build fits, beside a copy captured before an earlier start stopped, then damaged. */
async function aWorkspaceBeside(
  damage: keyof typeof DAMAGES,
): Promise<{ userData: string; damaged: string }> {
  const userData = join(await aRoot(), 'data')
  await makeRecoveryFixture(userData, { migrations: THIS_BUILD, checkpoints: [] })
  const captured = await captureCheckpoint({
    userData,
    ownership: 'sole',
    appVersion: THIS_VERSION,
    build: null,
    reason: 'before-migration',
    verifyCopy: checkTheCopyHere,
  })
  await DAMAGES[damage](userData, captured.manifest.id)
  return { userData, damaged: checkpointDir(userData, captured.manifest.id) }
}

const aMigratingStart = async (
  userData: string,
  over: Partial<CoordinatorDeps> = {},
): Promise<CoordinatorDeps> =>
  checkOf(userData, {
    buildMigrationsFolder: await aBuildWithOneMoreMigration({ root: aRoot }),
    ...over,
  }).deps

it.each(damages)(
  'a start with nothing to migrate opens beside an unfinished copy %s, and leaves it be',
  async (damage) => {
    const { userData, damaged } = await aWorkspaceBeside(damage)
    const left = (await readdir(damaged)).sort()

    expect(await inspect(checkOf(userData).deps)).toEqual({
      kind: 'open',
      checkpoint: 'not-needed',
    })
    expect((await readdir(damaged)).sort()).toEqual(left)
  },
)

it.each(damages)(
  'a start that migrates beside an unfinished copy %s makes a good copy first',
  async (damage) => {
    const { userData, damaged } = await aWorkspaceBeside(damage)

    expect(await inspect(await aMigratingStart(userData))).toEqual({
      kind: 'open',
      checkpoint: 'made',
    })
    const copies = await listCheckpoints(userData)
    expect(copies).toHaveLength(1)
    expect(copies[0]!.folder).not.toBe(damaged)
    expect(copies[0]!.manifest.reason).toBe('before-migration')
    expect(await isIntact(copies[0]!)).toBe(true)
    // Making the new copy clears the leftover, as it clears any unfinished folder.
    expect(existsSync(damaged)).toBe(false)
  },
)

it.each(damages)(
  'a start that migrates beside an unfinished copy %s does not open when no good copy can be made',
  async (damage) => {
    const { userData } = await aWorkspaceBeside(damage)

    expect(await inspect(await aMigratingStart(userData, { freeBytes: () => 0 }))).toMatchObject({
      kind: 'failed',
      reason: 'checkpoint-failed',
    })
    expect(await listCheckpoints(userData)).toEqual([])
  },
)
