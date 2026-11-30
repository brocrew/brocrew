import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { SessionBundle } from '../src/main/archive/export-session'
import { CLAUDE_JSONL } from '../src/main/providers/claude/transcripts'
import type { CheckpointRow } from '../src/main/db/window-fold-checkpoint'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import type { RuntimeHost, RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

vi.mock('../src/main/db/window-fold-checkpoint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/main/db/window-fold-checkpoint')>()),
  checkpointMaker: () => 'fictional-build',
}))

/**
 * Card 327 W8a: what a close, a quit, a bundle import and the window checkpoint write is on its
 * rows by the time the door answers. Every expectation reads the rows the moment the caller
 * answers.
 */
const scratch = hostsOverAScratchDatabase('fictional-teardown-and-import-')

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
    windowReads: { windowFoldKept: { stamp: unknown; token: string } | undefined }
    keepTheWindowCheckpoint(): Promise<void>
  }
  const writer = {}
  const stamp = () => ({ writer, watcher: 0, revision: 1n, dataVersion: seenAt(), at: 0 })
  at.deps.windowReader = {
    read: async (): Promise<WindowReadResult> =>
      ({ kind: 'checkpoint', rows }) as unknown as WindowReadResult,
    close: async () => {},
  }
  at.deps.windowWriterStamp = Object.assign(stamp, {
    changedOwners: () => [],
  }) as unknown as RuntimeHostDeps['windowWriterStamp']
  at.windowReads.windowFoldKept = { stamp: stamp(), token: 'fictional-token' }
  return () => at.keepTheWindowCheckpoint()
}

const aFold = (sessionId: string, index: number): CheckpointRow => ({
  fold: 'routes',
  sessionId,
  generation: 0,
  newest: index,
  rows: 1,
  answer: '{}',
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
