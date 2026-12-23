import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readProviderDatabase } from '../src/main/database/sqlite/evidence/provider-database'
import { runVersionInItsOwnHome } from '../src/main/providers/program-version-run'

/** Refuses to remove a throwaway folder, as Windows does while another program has it open. */
const { heldRemoval } = vi.hoisted(() => ({
  heldRemoval:
    <A extends unknown[]>(remove: (path: string, ...rest: A) => unknown) =>
    (path: string, ...rest: A) => {
      if (/brobot2-provider-db-|fictional-version-/.test(path))
        throw Object.assign(new Error('fictional held folder'), { code: 'EBUSY' })
      return remove(path, ...rest)
    },
}))
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>()
  return { ...real, rmSync: heldRemoval(real.rmSync as never) }
})
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, rm: async (path: string, how: object) => heldRemoval(real.rm)(path, how) }
})

let folder = ''
beforeEach(() => {
  // Everything these reads leave behind goes in here, and is removed with it.
  folder = mkdtempSync(join(tmpdir(), 'fictional-held-'))
  for (const name of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(name, folder)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(folder, { recursive: true, force: true })
})

it('gives what it read from a provider’s database when its copy is still held', () => {
  const file = join(folder, 'state.sqlite')
  const db = new Database(file)
  db.exec("CREATE TABLE thread (title TEXT); INSERT INTO thread VALUES ('Fictional title')")
  db.close()

  expect(
    readProviderDatabase(file, (copy) => copy.prepare('SELECT title FROM thread').get()),
  ).toEqual({ title: 'Fictional title' })
})

it('gives the version a program printed when its throwaway home is still held', async () => {
  const printed = await runVersionInItsOwnHome(process.execPath, 'fictional-version-', () => ({}))

  expect(printed.trim()).toBe(process.version)
})
