import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserHomeSession } from '../src/main/adopt/user-homes'
import { importFromHome, type HomeConversation } from '../src/main/archive/import-from-home'
import { readLines } from '../src/main/archive/native-file'
import type { LibraryAdoption } from '../src/main/database/library-adoption'
import type { StarredConversations } from '../src/main/database/starred-conversations'
import { asyncLedgerGenerations } from '../src/main/database/sqlite/ledger/generations'
import { asyncLibraryAdoption } from '../src/main/database/sqlite/ledger/library-adoption'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * Card 327 W4: starring a conversation and importing one from a provider home write through
 * awaited commands. Here each command starts a turn later, as it will once the writer runs on its
 * own worker, so a caller that does not await one answers before its write: every expectation
 * below is read the moment the caller answers.
 */
const later = () => new Promise<void>((resolve) => setImmediate(resolve))

function starringATurnLater(starring: StarredConversations): StarredConversations {
  return { starConversation: async (said) => (await later(), starring.starConversation(said)) }
}

function adoptionATurnLater(
  adoption: LibraryAdoption,
  meanwhile: () => void = () => {},
): LibraryAdoption {
  return {
    recordDiscovered: async (...said) => (await later(), adoption.recordDiscovered(...said)),
    learnDescent: async (...said) => (await later(), adoption.learnDescent(...said)),
    adoptFromHome: async (...said) => (await later(), meanwhile(), adoption.adoptFromHome(...said)),
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const CLAUDE_FIXTURE = join(here, 'fixtures/claude-transcript.jsonl')
const CHILD = { parentSessionId: 'parent-thread', depth: 1, nickname: 'Turing' }
const sink = {
  ownerId: 'fictional-window',
  aPersonIsBehindIt: true,
  alive: true,
  send() {},
  sendLiveness() {},
}

describe('the Library writes answer only after their writes', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-library-writes-')
  const announce = vi.fn()
  let found: UserHomeSession[]
  let host: RuntimeHost

  function plant(sessionId: string): UserHomeSession {
    mkdirSync(join(scratch.dir, 'home'), { recursive: true })
    const path = join(scratch.dir, 'home', `${sessionId}.jsonl`)
    writeFileSync(path, readFileSync(CLAUDE_FIXTURE, 'utf8'))
    return {
      provider: 'claude',
      sessionId,
      cwd: join(scratch.dir, 'work'),
      path,
      bytes: readFileSync(path).length,
      updatedAt: 2_000,
      createdAt: 1_000,
      profileId: null,
    }
  }

  beforeEach(() => {
    announce.mockClear()
    found = []
    host = scratch.host({ announce, userHomeSessions: () => ({ found, skipped: [] }) })
    const library = (
      host as unknown as {
        libraryImport: { starring: StarredConversations; adoption: LibraryAdoption }
      }
    ).libraryImport
    library.starring = starringATurnLater(library.starring)
    library.adoption = adoptionATurnLater(library.adoption)
  })

  const star = (starred: boolean) =>
    executeRuntimeCommand(host, sink, {
      kind: 'setStarredConversation',
      target: { provider: 'claude', providerSessionId: 'thread-1' },
      starred,
    })

  it('a star and an unstar have written and said so when they answer', async () => {
    await star(true)
    expect([...scratch.store.starredLibraryIds()]).toEqual(['claude:thread-1'])
    expect(announce).toHaveBeenCalledWith({ what: 'starred-conversations' })

    announce.mockClear()
    await star(false)
    expect(scratch.store.starredLibraryIds().size).toBe(0)
    expect(announce).toHaveBeenCalledWith({ what: 'starred-conversations' })
  })

  it('a star that changes nothing says nothing', async () => {
    await star(true)
    announce.mockClear()
    await star(true)
    expect(announce).not.toHaveBeenCalledWith({ what: 'starred-conversations' })
  })

  it('a starred record is starred under its Library id when the record star answers', async () => {
    found = [plant('thread-1')]
    const imported = await host.importUserHomeSession('claude', 'thread-1')
    const recordId = imported.sessionId!
    await executeRuntimeCommand(host, sink, {
      kind: 'setStarredConversation',
      target: { recordId },
      starred: true,
    })
    expect([...scratch.store.starredLibraryIds()]).toEqual(['claude:thread-1'])
  })

  it('an import from a home has recorded the conversation when it answers', async () => {
    found = [plant('thread-1')]
    const imported = await host.importUserHomeSession('claude', 'thread-1')
    expect(imported).toMatchObject({ outcome: 'imported', readable: true })
    expect(imported.sessionId).toEqual(expect.any(String))
    expect(scratch.store.recorded().map((one) => one.sessionId)).toEqual([imported.sessionId])
  })
})

describe('importing from a home writes its row through awaited commands', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-home-writes-')
  let issued: number
  beforeEach(() => {
    issued = 0
  })

  function source(child?: HomeConversation['child']): HomeConversation {
    const path = join(scratch.dir, 'thread-1.jsonl')
    writeFileSync(path, readFileSync(CLAUDE_FIXTURE, 'utf8'))
    return {
      provider: 'claude',
      sessionId: 'thread-1',
      cwd: join(scratch.dir, 'work'),
      path,
      updatedAt: 1_700_000_000_000,
      createdAt: 1_699_000_000_000,
      profileId: null,
      ...(child ? { child } : {}),
    }
  }

  const run = (from: HomeConversation, meanwhile?: () => void) =>
    importFromHome(
      {
        store: scratch.store,
        adoption: adoptionATurnLater(asyncLibraryAdoption(scratch.store), meanwhile),
        generations: asyncLedgerGenerations(scratch.store),
        newSessionId: () => `sess_${++issued}`,
        connectionIdFor: () => undefined,
        lines: (path) => (from, maxLines) => readLines(path, from, maxLines),
      },
      from,
      () => false,
    )

  it('a known conversation has learned its descent when the import answers', async () => {
    expect(await run(source())).toBe('imported')
    expect(scratch.store.recorded()[0]?.child).toBeNull()

    expect(await run(source(CHILD))).toBe('up-to-date')
    expect(scratch.store.recorded()).toHaveLength(1)
    expect(scratch.store.recorded()[0]?.child).toEqual(CHILD)
  })

  it('a row recorded for it after the lookup is the one it is imported into', async () => {
    const from = source()
    const outcome = await run(from, () =>
      scratch.store.adopt({
        id: 'sess_meanwhile',
        provider: from.provider,
        sessionId: from.sessionId,
        cwd: from.cwd,
        profileId: null,
        updatedAt: from.updatedAt,
        createdAt: from.createdAt,
      }),
    )
    expect(outcome).toBe('imported')
    expect(scratch.store.recorded().map((one) => one.sessionId)).toEqual(['sess_meanwhile'])
    expect(scratch.store.events('sess_meanwhile').length).toBeGreaterThan(0)
  })
})
