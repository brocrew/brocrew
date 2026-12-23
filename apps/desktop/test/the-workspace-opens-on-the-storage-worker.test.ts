import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { openDatabase, openReadOnlyDatabase, type AppDatabase } from '../src/main/db/connection'
import { counted, NewerDatabaseError, UnreadableDatabaseError } from '../src/main/db/newer-database'
import { OPEN_IN_0_2_18_FIRST } from '../src/main/database/sqlite/workspace/side-file-import'
import { ROUTED_PARENT } from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import {
  describeOpenFailure,
  MigrationFailed,
  openFailureFrom,
  openWorkspaceDatabase,
} from '../src/main/db/open-workspace-database'
import {
  buildLineage,
  migrationsRecordedIn,
  type BuildMigration,
} from '../src/main/recovery/database-facts'
import { workspaceOpening } from '../src/main/storage/workspace-opening'
import { WorkspaceUnavailable } from '../src/main/workspace-startup'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { captureLog } from './lib/log-file'

/**
 * Card 359 S1: the start's database open runs on the storage worker. Main gets the database ready
 * and opens it without migrating; a failure arrives as the same error the open threw on main; the
 * trace's migration phase spans only the migrations; a quit waits for the worker to exit.
 *
 * Throwaway databases only, in this run's own temp folders.
 */

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
let bundles: string
let storage: string
let build: readonly BuildMigration[] = []
const folders: string[] = []
const open: AppDatabase[] = []
beforeAll(async () => {
  bundles = mkdtempSync(join(tmpdir(), 'brobot-opening-bundle-'))
  storage = await bundleAWorker('src/main/db/storage.worker.ts', bundles, 'storage.cjs')
  build = await buildLineage(MIGRATIONS)
}, 120_000)
afterAll(() => {
  rmSync(bundles, { recursive: true, force: true })
})
afterEach(() => {
  for (const db of open.splice(0)) if (db.open) db.close()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const aFolder = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'brobot-opens-on-worker-'))
  folders.push(folder)
  return folder
}
const exits: Promise<number>[] = []
const opening = () =>
  workspaceOpening((request) => {
    const worker = new Worker(storage, { workerData: { maintenance: request } })
    exits.push(new Promise((resolve) => worker.once('exit', resolve)))
    return worker
  })
const request = (folder: string, existing = false) => ({
  file: join(folder, 'brobot2.sqlite'),
  folder,
  existing,
  migrationsFolder: MIGRATIONS,
  build,
})
const steps = () => {
  const said: string[] = []
  const built: [number, number][] = []
  return {
    said,
    built,
    migration: {
      begun: () => said.push('begun'),
      ended: () => said.push('ended'),
      building: (done: number, total: number) => built.push([done, total]),
    },
  }
}
const recorded = (db: AppDatabase): number | null => {
  const record = migrationsRecordedIn(db)
  return record.kind === 'recorded' ? record.migrations.length : null
}
const routingIndexes = (db: AppDatabase): number =>
  (
    db
      .prepare(
        "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('events_request_parent_idx', 'events_request_routed_to_idx')",
      )
      .get() as { n: number }
  ).n
/** A stand-in for the opening worker, driven message by message. */
const aStandInOpening = () => {
  const worker = new EventEmitter()
  const runner = workspaceOpening(() => worker as unknown as Worker)
  return { worker, runner }
}
/** Whether `promise` has settled after the given wait. */
const settledWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> => {
  let settled = false
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  )
  await new Promise((resolve) => setTimeout(resolve, ms))
  return settled
}

it('a new workspace is migrated on the worker; main opens it ready', async () => {
  const folder = aFolder()
  const { said, migration } = steps()
  await opening().open(request(folder), migration)
  expect(await exits.at(-1)).toBe(0)
  expect(said).toEqual(['begun', 'ended'])
  // The worker closed its connection last, so its log was folded back in.
  expect(existsSync(join(folder, 'brobot2.sqlite-wal'))).toBe(false)
  const db = openDatabase(join(folder, 'brobot2.sqlite'), { fileMustExist: true })
  open.push(db)
  expect(recorded(db)).toBe(build.length)
  // Main's first write comes after the open, so it never meets the index build's write lock.
  expect(routingIndexes(db)).toBe(2)
})

it('says before each index it builds how many are built, of how many this open builds, and nothing once they all exist', async () => {
  const folder = aFolder()
  const first = steps()
  await opening().open(request(folder), first.migration)
  const total = first.built.length
  expect(total).toBeGreaterThan(1)
  expect(first.built).toEqual(Array.from({ length: total }, (_, done) => [done, total]))

  const again = steps()
  await opening().open(request(folder, true), again.migration)
  expect(again.built).toEqual([])
})

it('the migrations end before the routing indexes build, so the start can say it is updating', () => {
  const folder = aFolder()
  let builtWhenMigrated: number | null = null
  const db = openWorkspaceDatabase({
    ...request(folder),
    migrate: (apply) => {
      apply()
      const reader = openReadOnlyDatabase(join(folder, 'brobot2.sqlite'), 1000)
      builtWhenMigrated = routingIndexes(reader)
      reader.close()
    },
  })
  open.push(db)
  expect(builtWhenMigrated).toBe(0)
  expect(routingIndexes(db)).toBe(2)
})

it('the open is answered only once the worker has exited, after the migrations end', async () => {
  const { worker, runner } = aStandInOpening()
  const { said, migration } = steps()
  const opened = runner.open(request(aFolder()), migration)
  worker.emit('message', { migrating: true })
  worker.emit('message', { migrated: true })
  expect(said).toEqual(['begun', 'ended'])
  expect(await settledWithin(opened, 50)).toBe(false)
  worker.emit('message', { ok: true, value: null })
  worker.emit('exit', 0)
  await expect(opened).resolves.toBeUndefined()
})

it('a quit waits for the migrations, but not for the index build after them', async () => {
  const migrating = aStandInOpening()
  void migrating.runner.open(request(aFolder()), steps().migration).catch(() => undefined)
  migrating.worker.emit('message', { migrating: true })
  const waiting = migrating.runner.stop()
  expect(await settledWithin(waiting, 50)).toBe(false)
  migrating.worker.emit('exit', 0)
  await expect(waiting).resolves.toBeUndefined()

  const building = aStandInOpening()
  void building.runner.open(request(aFolder()), steps().migration).catch(() => undefined)
  building.worker.emit('message', { migrating: true })
  building.worker.emit('message', { migrated: true })
  expect(await settledWithin(building.runner.stop(), 50)).toBe(true)
})

it('an index the worker could not create is said on main, and the workspace still opens', async () => {
  const folder = aFolder()
  await opening().open(request(folder), steps().migration)
  const blocked = openDatabase(join(folder, 'brobot2.sqlite'), { fileMustExist: true })
  blocked.exec('DROP INDEX events_request_parent_idx; CREATE TABLE events_request_parent_idx (x)')
  blocked.close()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    await opening().open(request(folder, true), steps().migration)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('events_request_parent_idx'))
  } finally {
    warn.mockRestore()
  }
})

it('each index the worker builds is logged on main with its seconds and size, once', async () => {
  const captured = await captureLog()
  try {
    const folder = aFolder()
    await opening().open(request(folder), steps().migration)
    const built = async () =>
      (await captured.text()).split(/\r?\n/).filter((line) => line.includes('built the index'))
    const lines = await built()
    expect(lines).toContainEqual(
      expect.stringMatching(
        /\[info\] +\(database\) built the index events_pieces_keys_idx in \d+\.\d s, \d+ MB$/,
      ),
    )
    expect(lines.filter((line) => line.includes('events_request_parent_idx '))).toHaveLength(1)
    await opening().open(request(folder, true), steps().migration)
    expect(await built()).toEqual(lines)
  } finally {
    await captured.close()
  }
})

it('a workspace that skipped 0.2.18 is stopped on the worker with the same sentence, unmigrated', async () => {
  const folder = aFolder()
  writeFileSync(join(folder, 'archived.json'), '{"version":1}')
  const { said, migration } = steps()
  await expect(opening().open(request(folder), migration)).rejects.toThrow(OPEN_IN_0_2_18_FIRST)
  expect(said).toEqual([])
  expect(existsSync(join(folder, 'archived.json'))).toBe(true)
})

it('a database a newer build migrated is refused on the worker as on main, untouched', async () => {
  const folder = aFolder()
  const made = openWorkspaceDatabase(request(folder))
  made
    .prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)')
    .run(
      createHash('sha256').update('-- a newer build').digest('hex'),
      counted(build).latest + 60_000,
    )
  made.close()
  const before = readFileSync(join(folder, 'brobot2.sqlite'))
  const { said, migration } = steps()
  const refused = await opening()
    .open(request(folder, true), migration)
    .then(
      () => null,
      (error: unknown) => error,
    )
  expect(refused).toBeInstanceOf(NewerDatabaseError)
  expect((refused as NewerDatabaseError).folder).toBe(folder)
  expect(said).toEqual([])
  expect(readFileSync(join(folder, 'brobot2.sqlite')).equals(before)).toBe(true)
})

it('an existing workspace whose database is gone is unavailable, and the worker creates nothing', async () => {
  const folder = aFolder()
  const { migration } = steps()
  await expect(opening().open(request(folder, true), migration)).rejects.toThrow(
    WorkspaceUnavailable,
  )
  expect(existsSync(join(folder, 'brobot2.sqlite'))).toBe(false)
})

it('each failure crosses from the worker as the error main threw, with the same words', () => {
  const file = '/fictional/brobot2.sqlite'
  const newer = new NewerDatabaseError('/fictional', {
    kind: 'newer',
    inTheDatabase: { count: 3, latest: 30 },
    inTheBuild: { count: 2, latest: 20 },
  })
  const failures: Error[] = [
    new MigrationFailed("BroCrew could not update this workspace's data: fictional", {
      cause: new Error('fictional'),
    }),
    newer,
    new UnreadableDatabaseError('/fictional', 'fictional detail'),
    new WorkspaceUnavailable(file, new Error('fictional cause')),
    new Error('fictional other'),
  ]
  for (const failure of failures) {
    const crossed = openFailureFrom(structuredClone(describeOpenFailure(failure, file)))
    expect(crossed.constructor).toBe(failure.constructor)
    expect(crossed.message).toBe(failure.message)
  }
  const migration = openFailureFrom(describeOpenFailure(failures[0], file))
  expect((migration.cause as Error).message).toBe('fictional')
  expect((openFailureFrom(describeOpenFailure(newer, file)) as NewerDatabaseError).fit).toEqual(
    newer.fit,
  )
})

it('a quit waits for the opening worker to exit, and nothing opens after it', async () => {
  const folder = aFolder()
  const runner = opening()
  const { migration } = steps()
  const opened = runner.open(request(folder), migration).then(
    () => 'opened',
    () => 'refused',
  )
  await runner.stop()
  expect(await exits.at(-1)).toBe(0)
  expect(await opened).toBe('refused')
  await expect(runner.open(request(aFolder()), migration)).rejects.toThrow(
    'The workspace is closing.',
  )
})

it('a process killed while the indexes build leaves a workspace the next open opens and indexes', async () => {
  const folder = aFolder()
  const file = join(folder, 'brobot2.sqlite')
  await opening().open(request(folder), steps().migration)
  // Enough rows that each index takes a moment to build, so the kill lands inside the first one.
  const rows = 120_000
  const seeding = openDatabase(file, { fileMustExist: true })
  createSessionStore(seeding).create({
    id: 'fictional-asker',
    provider: 'codex',
    cwd: folder,
    approvalMode: 'ask',
    profileId: 'd',
  })
  const insert = seeding.prepare(
    "INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, 'fictional-asker', 0, ?, ?, ?, 1)",
  )
  const words = JSON.stringify({ type: 'assistant_delta', text: 'Fictional words. '.repeat(90) })
  const routed = '{"type":"request_routed","to":"the-parent","parent":"fictional-parent"}'
  seeding.transaction(() => {
    for (let n = 0; n < rows; n++) {
      const kind = n % 100 === 0 ? 'request_routed' : 'assistant_delta'
      insert.run(`fictional-${n}`, n, kind, kind === 'request_routed' ? routed : words)
    }
  })()
  seeding.exec('DROP INDEX events_request_parent_idx; DROP INDEX events_request_routed_to_idx')
  seeding.close()

  const script = join(bundles, 'open-in-a-process.cjs')
  writeFileSync(
    script,
    `const { Worker } = require('node:worker_threads')
const worker = new Worker(process.argv[2], { workerData: { maintenance: { kind: 'open', opening: JSON.parse(process.argv[3]) } } })
worker.on('message', (message) => { if ('migrated' in message) process.stdout.write('migrated\\n') })`,
  )
  const opener = spawn(process.execPath, [script, storage, JSON.stringify(request(folder, true))], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const gone = new Promise<NodeJS.Signals | null>((resolve) =>
    opener.once('exit', (_code, signal) => resolve(signal)),
  )
  await new Promise<void>((resolve) =>
    opener.stdout.on('data', (chunk: Buffer) => {
      if (String(chunk).includes('migrated')) resolve()
    }),
  )
  opener.kill('SIGKILL')
  expect(await gone).toBe('SIGKILL')
  const killed = openReadOnlyDatabase(file, 1000)
  expect(routingIndexes(killed)).toBe(0)
  killed.close()

  await opening().open(request(folder, true), steps().migration)
  const db = openDatabase(file, { fileMustExist: true })
  open.push(db)
  expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
  expect(routingIndexes(db)).toBe(2)
  expect((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n).toBe(rows)
  expect(
    db
      .prepare(
        `SELECT count(*) AS n FROM events WHERE type = 'request_routed' AND ${ROUTED_PARENT} = ?`,
      )
      .get('fictional-parent'),
  ).toEqual({ n: rows / 100 })
}, 120_000)
