import { serialize } from 'node:v8'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { SessionBundle } from '../src/main/archive/export-session'
import type { BundleImports } from '../src/main/database/bundle-imports'
import type { SessionLives } from '../src/main/database/session-lives'
import type { WindowCheckpoint } from '../src/main/database/window-checkpoint'
import { CLAUDE_JSONL } from '../src/main/providers/claude/transcripts'
import type { CheckpointRow } from '../src/main/db/window-fold-checkpoint'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import type { RuntimeHost, RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import type { FakeRuntime } from '@brobot2/runtime/testing'
import {
  hostsOverAScratchDatabase,
  oneRuntimePerProvider,
} from './lib/hosts-over-a-scratch-database'

vi.mock('../src/main/db/window-fold-checkpoint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/main/db/window-fold-checkpoint')>()),
  checkpointMaker: () => 'fictional-build',
}))

/**
 * Card 327 W8a: what a close, a quit, a bundle import and the window checkpoint write is on its
 * rows by the time the door answers. Every expectation reads the rows the moment the caller
 * answers. The second run makes each command start a turn later, as it will once the writer runs
 * on its own worker, so a caller that does not await one answers before its write.
 */
const scratch = hostsOverAScratchDatabase('fictional-teardown-and-import-')

const later = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Each command of `commands` starts a turn later than it is called. */
function aTurnLater<T extends object>(commands: T): T {
  return Object.fromEntries(
    Object.entries(commands).map(([name, command]) => [
      name,
      async (...said: unknown[]) => {
        await later()
        return (command as (...a: unknown[]) => unknown)(...said)
      },
    ]),
  ) as T
}

const statusOf = (sessionId: string): string | undefined =>
  (
    scratch.db.prepare('SELECT status FROM provider_session WHERE id = ?').get(sessionId) as
      { status: string } | undefined
  )?.status

async function running(host: RuntimeHost, window: RecordingSink): Promise<string> {
  const { sessionId } = await host.createSession(
    { provider: 'claude', model: 'fake-claude-a', reasoningEffort: 'high' },
    window,
  )
  return sessionId
}

/** A fictional exported conversation of `entries` messages. */
function aBundle(entries: number): SessionBundle {
  return {
    bundleVersion: 2,
    meta: {
      sessionId: 'fictional-exported-elsewhere',
      provider: 'claude',
      ref: { provider: 'claude', sessionId: 'fictional-thread', cwd: '/tmp/there', rotation: 0 },
      cwd: '/tmp/there',
      profileId: 'default',
      status: 'ended',
      adoptedAt: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000,
    },
    raw: { format: CLAUDE_JSONL, frames: ['{"line":1}'] },
    ledger: Array.from({ length: entries }, (_, index) => ({
      ordinal: index,
      at: 1_700_000_000_000 + index,
      event: { type: 'assistant_message' as const, text: `fictional message ${index}` },
    })),
  }
}

const importedRows = () =>
  scratch.db
    .prepare(`SELECT id FROM provider_session WHERE external_ref LIKE '%fictional-thread%'`)
    .all()

/** The window reader and writer stamp the checkpoint reads, with `rows` kept under one token. */
function aCheckpointReader(
  host: RuntimeHost,
  rows: readonly CheckpointRow[],
  seenAt: () => bigint,
) {
  const at = host as unknown as {
    deps: RuntimeHostDeps
    windowReads: {
      windowFoldKept: { stamp: unknown; token: string } | undefined
      keepCheckpoint(): Promise<void>
    }
  }
  const writer = {}
  const stamp = () => ({ writer, revision: 1n, dataVersion: seenAt(), at: 0 })
  at.deps.windowReader = {
    read: async (): Promise<WindowReadResult> =>
      ({ kind: 'checkpoint', rows }) as unknown as WindowReadResult,
    close: async () => {},
  }
  at.deps.windowWriterStamp = Object.assign(stamp, {
    changedOwners: () => [],
  }) as unknown as RuntimeHostDeps['windowWriterStamp']
  at.windowReads.windowFoldKept = { stamp: stamp(), token: 'fictional-token' }
  return () => at.windowReads.keepCheckpoint()
}

const aFold = (sessionId: string, index: number): CheckpointRow => ({
  fold: 'routes',
  sessionId,
  generation: 0,
  newest: index,
  rows: 1,
  answer: serialize({}),
})

const keptCheckpointRows = () =>
  (scratch.db.prepare('SELECT count(*) AS c FROM window_fold_checkpoint').get() as { c: number }).c

const dataVersion = () => BigInt(scratch.db.pragma('data_version', { simple: true }) as number)

function theCases(made: (host: RuntimeHost) => RuntimeHost): void {
  const aHost = () => made(scratch.host())

  it('a close writes the conversation’s ending before it answers', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    await host.close(sessionId, window)
    expect(statusOf(sessionId)).toBe('ended')
  })

  it('a failed ending write still lets the close finish, and leaves the row as it was', async () => {
    const host = aHost()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    const before = statusOf(sessionId)
    scratch.db.exec(`
      CREATE TEMP TRIGGER stop_the_ending BEFORE UPDATE OF status ON provider_session
      WHEN new.status = 'ended'
      BEGIN SELECT RAISE(ABORT, 'fictional ending write was interrupted'); END
    `)
    try {
      await host.close(sessionId, window)
    } finally {
      scratch.db.exec('DROP TRIGGER stop_the_ending')
    }
    expect(statusOf(sessionId)).toBe(before)
  })

  it('the quit’s record of what it closed is kept when that step answers', async () => {
    const host = aHost()
    const sessionId = await running(host, new RecordingSink('webContents:1'))
    await host.recordOpenForQuit()
    expect(scratch.store.whatTheQuitClosed()).toEqual([sessionId])
  })

  it('a quit that closes every conversation keeps that record before it answers', async () => {
    const host = aHost()
    const sessionId = await running(host, new RecordingSink('webContents:1'))
    await host.closeAll()
    expect(scratch.store.whatTheQuitClosed()).toEqual([sessionId])
  })

  it('a failed quit record is said, and the quit still finishes', async () => {
    const host = aHost()
    await running(host, new RecordingSink('webContents:1'))
    const warned = vi.spyOn(console, 'warn')
    scratch.db.exec(`
      CREATE TEMP TRIGGER stop_the_quit_record BEFORE UPDATE OF closed_by_the_quit_at ON provider_session
      BEGIN SELECT RAISE(ABORT, 'fictional quit record was interrupted'); END
    `)
    let said: string
    try {
      await host.closeAll()
    } finally {
      scratch.db.exec('DROP TRIGGER stop_the_quit_record')
      said = warned.mock.calls.flat().join(' ')
      warned.mockRestore()
    }
    expect(scratch.store.whatTheQuitClosed()).toEqual([])
    expect(said).toContain('fictional quit record was interrupted')
  })

  it('an imported bundle is a conversation, with its whole ledger, when the import answers', async () => {
    const host = aHost()
    const { sessionId } = await host.importBundle(aBundle(3))
    expect(scratch.store.find(sessionId)).not.toBeNull()
    expect(scratch.store.events(sessionId).map((entry) => entry.ordinal)).toEqual([0, 1, 2])
  })

  it('a bundle imported again joins the conversation it made', async () => {
    const host = aHost()
    const first = await host.importBundle(aBundle(3))
    const again = await host.importBundle(aBundle(3))
    expect(again.sessionId).toBe(first.sessionId)
    expect(importedRows()).toHaveLength(1)
    expect(scratch.store.sourceSessionIds(first.sessionId)).toContain(
      'fictional-exported-elsewhere',
    )
  })

  it('two imports of one bundle at once make one conversation', async () => {
    const host = aHost()
    const [one, other] = await Promise.all([
      host.importBundle(aBundle(2)),
      host.importBundle(aBundle(2)),
    ])
    expect(other.sessionId).toBe(one.sessionId)
    expect(importedRows()).toHaveLength(1)
  })

  it('a bundle file is a conversation when its import answers', async () => {
    const host = aHost()
    const path = join(scratch.dir, 'fictional.brobot-session.json')
    writeFileSync(path, JSON.stringify(aBundle(2)))
    const imported = await host.importBundleFile(path)
    expect(imported).toMatchObject({ ok: true, already: false })
    if (!imported.ok) throw new Error(imported.reason)
    expect(scratch.store.events(imported.sessionId)).toHaveLength(2)
  })

  it('a kept window checkpoint is on its table when the keep answers', async () => {
    const host = aHost()
    const sessionId = await running(host, new RecordingSink('webContents:1'))
    const keep = aCheckpointReader(host, [aFold(sessionId, 0)], dataVersion)
    await keep()
    expect(keptCheckpointRows()).toBe(1)
  })

  it.each([
    { cost: 'new answers', bytes: 600 * 1024, replacedBytes: 0 },
    { cost: 'answers replaced on disk', bytes: 32, replacedBytes: 600 * 1024 },
  ])(
    'yields between writes when $cost reach the byte budget first',
    async ({ bytes, replacedBytes }) => {
      const host = aHost()
      const rows = Array.from({ length: 3 }, (_, index) => ({
        ...aFold(`fictional-checkpoint-${index}`, index),
        answer: new Uint8Array(bytes),
        replacedBytes,
      }))
      const keep = scratch.store.keepWindowFoldCheckpoint.bind(scratch.store)
      let yielded = false
      const turns: boolean[] = []
      const keeps = vi
        .spyOn(scratch.store, 'keepWindowFoldCheckpoint')
        .mockImplementation((...args) => {
          turns.push(yielded)
          if (turns.length === 1)
            setImmediate(() => {
              yielded = true
            })
          return keep(...args)
        })
      await aCheckpointReader(host, rows, dataVersion)()

      expect(keeps.mock.calls.map(([, batch]) => batch)).toEqual(rows.map((row) => [row]))
      expect(turns).toEqual([false, true, true])
      expect(keptCheckpointRows()).toBe(3)
    },
  )

  it('a refused checkpoint batch keeps no later batch', async () => {
    const host = aHost()
    const sessionId = await running(host, new RecordingSink('webContents:1'))
    const rows = Array.from({ length: 101 }, (_, index) => aFold(sessionId, index))
    const keeps = vi.spyOn(scratch.store, 'keepWindowFoldCheckpoint')
    // Another connection committed since the writer looked, so the store refuses the first batch.
    const keep = aCheckpointReader(host, rows, () => dataVersion() + 1n)
    await keep()
    expect(keeps).toHaveBeenCalledTimes(1)
    expect(keptCheckpointRows()).toBe(0)
  })
}

describe('what a close, a quit, an import and the checkpoint write is kept when they answer', () => {
  theCases((host) => host)
})

describe('…when each of their writes starts a turn later', () => {
  theCases((host) => {
    const at = host as unknown as {
      sessionLives: SessionLives
      bundleImports: BundleImports
      windowCheckpoint: WindowCheckpoint
    }
    at.sessionLives = aTurnLater(at.sessionLives)
    at.bundleImports = aTurnLater(at.bundleImports)
    at.windowCheckpoint = aTurnLater(at.windowCheckpoint)
    return host
  })
})

/** `name` of `commands`, held until `release` is called; what else happened is in `said`. */
function heldUntilReleased<T extends object>(commands: T, name: keyof T, said: string[]) {
  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  const held = { ...commands } as Record<keyof T, unknown>
  const command = commands[name] as (...a: unknown[]) => Promise<unknown>
  held[name] = async (...args: unknown[]) => {
    await released
    said.push('written')
    return command(...args)
  }
  return { held: held as T, release }
}

describe('a door that writes waits for its command, however long the command takes', () => {
  /** The door's own work, given time to end without the write: it answers first if it does not wait. */
  const settled = (door: Promise<unknown>) =>
    Promise.race([door, new Promise<void>((resolve) => setTimeout(resolve, 1_500))])

  it('a close answers only once its ending is written', async () => {
    const host = scratch.host()
    const window = new RecordingSink('webContents:1')
    const sessionId = await running(host, window)
    const said: string[] = []
    const at = host as unknown as { sessionLives: SessionLives }
    const { held, release } = heldUntilReleased(at.sessionLives, 'terminate', said)
    at.sessionLives = held
    const closed = host.close(sessionId, window).then(() => said.push('answered'))
    await settled(closed)
    release()
    await closed
    expect(said).toEqual(['written', 'answered'])
  })

  it('a quit ends only once its record of what it closed is written', async () => {
    const host = scratch.host()
    await running(host, new RecordingSink('webContents:1'))
    const said: string[] = []
    const at = host as unknown as { sessionLives: SessionLives }
    const { held, release } = heldUntilReleased(at.sessionLives, 'closedByTheQuit', said)
    at.sessionLives = held
    const quit = host.closeAll().then(() => said.push('answered'))
    await settled(quit)
    release()
    await quit
    expect(said).toEqual(['written', 'answered'])
  })

  it('a reopen reads its history only once the turn the app left open is closed', async () => {
    const runtimes = new Map<string, FakeRuntime>()
    const window = new RecordingSink('webContents:1')
    const first = scratch.host({ createRuntime: oneRuntimePerProvider(() => runtimes) })
    const sessionId = await running(first, window)
    await first.close(sessionId, window)
    const host = scratch.host({ createRuntime: oneRuntimePerProvider(() => runtimes) })
    const said: string[] = []
    const at = host as unknown as { sessionLives: SessionLives }
    const { held, release } = heldUntilReleased(at.sessionLives, 'closeOpenTurn', said)
    at.sessionLives = held
    const reopened = host
      .reopenForAPerson(sessionId, window, null)
      .then(() => said.push('answered'))
    await settled(reopened)
    release()
    await reopened
    expect(said).toEqual(['written', 'answered'])
  })
})
