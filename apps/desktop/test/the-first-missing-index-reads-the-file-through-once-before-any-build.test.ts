import { rmSync } from 'node:fs'
import { expect, it, onTestFinished } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'
import { migrationsFolder } from './scheduled-jobs-clock-fixture'

/**
 * A build reads nearly the whole file in small pieces, so on a cold disk it takes minutes where one pass
 * through the file in large pieces first takes seconds. The pass is made only when an index has to be
 * built, once for all of them, only when the file fits the memory free now, and a pass that cannot be
 * made leaves the build as it was.
 */
const THE_PASS = /^read the file through once before the indexes/
const NO_PASS = /^did not read the file through before the indexes/
const COULD_NOT = /^could not read the file through before the indexes/
const BUILT = /^built the index/
const LOTS = () => Number.MAX_SAFE_INTEGER

/** The platform the build says it runs on, until the test ends. */
function onPlatform(platform: NodeJS.Platform) {
  const was = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { ...was, value: platform })
  onTestFinished(() => {
    Object.defineProperty(process, 'platform', was)
  })
}

function aWorld(platform: NodeJS.Platform = 'win32') {
  const folder = fixtureFolder('index-read-ahead-')
  // Opened first: the database's native module is picked by the platform it is loaded on.
  const db = fixtureDatabase(folder)
  onPlatform(platform)
  onTestFinished(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const said: string[] = []
  const warned: string[] = []
  const build = (freeMemory: () => number = LOTS) => {
    said.length = 0
    createRoutingParentIndex(
      db,
      (line) => warned.push(line),
      (line) => said.push(line),
      () => undefined,
      freeMemory,
    )
    return [...said]
  }
  const indexesMissing = () =>
    (
      db
        .prepare(
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'events_turn_fold_idx'`,
        )
        .get() as { n: number }
    ).n === 0
  return { db, build, warned, indexesMissing }
}

it('reads the file through once, before the first of the indexes it builds', () => {
  const { build, warned } = aWorld()
  const lines = build()
  expect(lines.filter((line) => THE_PASS.test(line))).toHaveLength(1)
  const builds = lines.filter((line) => BUILT.test(line))
  expect(builds.length).toBeGreaterThan(1)
  expect(lines.findIndex((line) => THE_PASS.test(line))).toBeLessThan(
    lines.findIndex((line) => BUILT.test(line)),
  )
  expect(warned).toEqual([])
})

it('reads nothing at an ordinary start, when every index is there', () => {
  const { build, indexesMissing } = aWorld()
  build()
  expect(indexesMissing()).toBe(false)
  expect(build()).toEqual([])
})

it('reads it through again only when one is missing again, and builds only that one', () => {
  const { db, build, indexesMissing } = aWorld()
  build()
  db.exec('DROP INDEX events_turn_fold_idx')
  expect(indexesMissing()).toBe(true)
  const lines = build()
  expect(lines.filter((line) => THE_PASS.test(line))).toHaveLength(1)
  expect(lines.filter((line) => BUILT.test(line))).toHaveLength(1)
  expect(indexesMissing()).toBe(false)
})

it('does not read a file that does not fit the memory free now, and builds as before', () => {
  const { build, indexesMissing } = aWorld()
  const lines = build(() => 1)
  expect(lines.filter((line) => THE_PASS.test(line))).toEqual([])
  expect(lines.filter((line) => NO_PASS.test(line))).toHaveLength(1)
  expect(lines.filter((line) => BUILT.test(line)).length).toBeGreaterThan(1)
  expect(indexesMissing()).toBe(false)
})

it('reads nothing on a Mac or on Linux, where closing a handle would end the locks SQLite holds', () => {
  for (const platform of ['darwin', 'linux'] as const) {
    const { build, indexesMissing } = aWorld(platform)
    const lines = build()
    expect(lines.filter((line) => /the file through/.test(line))).toEqual([])
    expect(lines.filter((line) => BUILT.test(line)).length).toBeGreaterThan(1)
    expect(indexesMissing()).toBe(false)
  }
})

it('builds as before when the file cannot be read through', () => {
  const db = openDatabase(':memory:')
  applyMigrations(db, migrationsFolder)
  onPlatform('win32')
  const said: string[] = []
  createRoutingParentIndex(
    db,
    () => undefined,
    (line) => said.push(line),
    () => undefined,
    LOTS,
  )
  expect(said.filter((line) => COULD_NOT.test(line))).toHaveLength(1)
  expect(said.filter((line) => BUILT.test(line)).length).toBeGreaterThan(1)
  db.close()
})
