import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import { deriveLedger } from '../src/main/archive/derive-ledger'
import { asyncLedgerGenerations } from '../src/main/database/sqlite/ledger/generations'
import { linesOf } from './helpers/provider-lines'
import { hostsOverAScratchDatabase, providerConfigOf } from './lib/hosts-over-a-scratch-database'

const SESSION = 'sess_imported'
const SINK = {
  ownerId: 'test',
  aPersonIsBehindIt: false,
  alive: true,
  send: () => {},
  sendLiveness: () => {},
}
/** Alternating user and assistant records, one event each: the smallest file worth projecting. */
const frames = (count: number): string[] =>
  Array.from({ length: count }, (_, index) =>
    JSON.stringify({
      type: index % 2 === 0 ? 'user' : 'assistant',
      timestamp: new Date(1_700_000_000_000 + index * 1_000).toISOString(),
      message: { content: `line ${index}` },
    }),
  )

/**
 * An imported conversation whose ledger projects its provider's file, with a host that can
 * reopen it, and a rebuild of that ledger already under way over a file long enough that it hands
 * the event loop back between many batches.
 */
async function aRebuildUnderWay(scratch: ReturnType<typeof hostsOverAScratchDatabase>) {
  const { store, dir } = scratch
  let held = frames(6)
  // The provider still holds the thread, so the person can reopen it.
  store.adopt({
    id: SESSION,
    provider: 'claude',
    sessionId: 'thread-planted',
    cwd: '/tmp/there',
    profileId: 'default',
    connectionId: 'claude:sign-in',
    updatedAt: 1_700_000_000_000,
    createdAt: 1_700_000_000_000,
  })
  store.setModel(SESSION, 'fake-claude-a')
  await deriveLedger(asyncLedgerGenerations(store), SESSION, 'claude', linesOf(held), {
    fallbackAt: 1_700_000_000_000,
  })
  expect(store.ledgerStatus(SESSION).derived).toBe('current')
  const provider = new FakeProviderSessions()
  provider.record('thread-planted', {
    cwd: '/tmp/there',
    providerHome: join(dir, 'homes', 'claude'),
    rotation: 0,
  })
  let issued = 0
  const host = scratch.host({
    createRuntime: (kind: 'claude' | 'codex') => new FakeRuntime(kind, { sessions: provider }),
    nativeTranscriptPath: () => {
      const path = join(dir, 'thread-planted.jsonl')
      writeFileSync(path, `${held.join('\n')}\n`)
      return path
    },
    newSessionId: () => `sess_host_${++issued}`,
    readProviderConfig: providerConfigOf('CLAUDE_CONFIG_DIR', 'x'),
  })
  const launches = () =>
    store.events(SESSION).filter(({ event }) => event.type === 'launched').length
  const before = launches()
  held = frames(60_006)

  const rebuilt = host.rebuildLedger(SESSION)
  for (let turn = 0; turn < 1_000 && store.ledgerStatus(SESSION).derived !== 'rebuilding'; turn++)
    await new Promise((resolve) => setImmediate(resolve))
  return { store, host, launches, before, rebuilt }
}

describe('a rebuild that is still running when its conversation is reopened', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-rebuild-reopen-')

  it('keeps what the reopened run recorded', async () => {
    const { store, host, launches, before, rebuilt } = await aRebuildUnderWay(scratch)
    try {
      // Control: the rebuild is under way, and the person reopens the conversation meanwhile.
      expect(store.ledgerStatus(SESSION).derived).toBe('rebuilding')
      await host.resumeSession(SESSION, SINK)
      const recorded = launches()
      expect(recorded).toBeGreaterThan(before)
      expect(store.ledgerStatus(SESSION).derived).toBe('rebuilding')

      const result = await rebuilt
      // Either the rebuild stood aside for the live conversation, or what it recorded survived.
      expect({ outcome: result.outcome, kept: launches() }).toEqual(
        result.outcome === 'in-use'
          ? { outcome: 'in-use', kept: launches() }
          : { outcome: result.outcome, kept: recorded },
      )
    } finally {
      await rebuilt.catch(() => undefined)
      await host.close(SESSION, SINK).catch(() => undefined)
    }
  }, 120_000)

  it('keeps what a reopened run recorded after that run has closed again', async () => {
    const { store, host, launches, before, rebuilt } = await aRebuildUnderWay(scratch)
    try {
      expect(store.ledgerStatus(SESSION).derived).toBe('rebuilding')
      // The person reopens the conversation and closes it again while the rebuild still runs, so
      // no slot is held any more when the rebuild reaches its flip.
      await host.resumeSession(SESSION, SINK)
      const recorded = launches()
      expect(recorded).toBeGreaterThan(before)
      await host.close(SESSION, SINK)
      expect(store.ledgerStatus(SESSION).derived).toBe('rebuilding')

      const result = await rebuilt
      expect({ outcome: result.outcome, kept: launches() }).toEqual({
        outcome: result.outcome,
        kept: recorded,
      })
    } finally {
      await rebuilt.catch(() => undefined)
    }
  }, 120_000)

  it('does not swap the new ledger in when the stop arrives at the flip', async () => {
    const { store } = scratch
    const held = frames(6)
    store.adopt({
      id: SESSION,
      provider: 'claude',
      sessionId: 'thread-planted',
      cwd: '/tmp/there',
      profileId: 'default',
      updatedAt: 1_700_000_000_000,
      createdAt: 1_700_000_000_000,
    })
    const generations = asyncLedgerGenerations(store)
    await deriveLedger(generations, SESSION, 'claude', linesOf(held), {
      fallbackAt: 1_700_000_000_000,
    })
    const before = store.events(SESSION).length
    // Control: asked once before the batch and not at all afterwards, the rebuild goes through.
    // The stop only arrives on the second question, the one asked at the flip.
    let asked = 0
    const outcome = await deriveLedger(generations, SESSION, 'claude', linesOf(frames(8)), {
      fallbackAt: 1_700_000_000_000,
      rebuild: true,
      cancelled: () => ++asked >= 2,
    })
    expect({
      outcome,
      derived: store.ledgerStatus(SESSION).derived,
      rows: store.events(SESSION).length,
    }).toEqual({
      outcome: 'stopped',
      derived: 'current',
      rows: before,
    })
  })
})
