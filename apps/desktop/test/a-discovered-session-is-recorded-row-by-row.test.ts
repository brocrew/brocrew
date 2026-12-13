import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeProjectDirName } from '@brobot2/runtime/claude'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { DiscoveredSession, Discovery } from '../src/main/adopt/discovery-types'
import { nativeTranscriptPath } from '../src/main/archive/native-file'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, type RuntimeEventSink } from '../src/main/runtime/runtime-host'
import type { RuntimeChangeMessage } from '../src/shared/runtime-ipc'
import { discoverEveryHomeIn } from './helpers/discover-every-home'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * **Each discovered conversation is recorded as one row, and the scan says so once its rows are
 * written.** A scan looks each one up, names or refreshes a row it already holds, or records a
 * new one; the report counts what the store answered. The rows are announced after they are
 * written and before the slower catch-up that imports transcripts.
 */

let dir: string
let userData: string
let db: AppDatabase
let store: SessionStore
/** What the host announced to its windows, in order. */
let announced: RuntimeChangeMessage[]
/** The ids the host asked for, in order. */
let allocated: string[]

beforeEach(() => {
  dir = fixtureFolder('brobot2-row-by-row-')
  userData = join(dir, 'userData')
  mkdirSync(userData, { recursive: true })
  db = fixtureDatabase(dir)
  store = createSessionStore(db)
  announced = []
  allocated = []
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

class NullSink implements RuntimeEventSink {
  readonly aPersonIsBehindIt = false
  readonly ownerId = 'owner:row-by-row'
  readonly alive = true
  send(): void {}
  sendLiveness(): void {}
}

/**
 * A host whose scan finds what `discovery` says. Its announcements reach `announced` through the
 * host's own `announce` door; `onAnnounce` sees each one as it is made.
 */
function aHost(
  discovery: () => Discovery,
  onAnnounce: (change: RuntimeChangeMessage) => void = () => {},
): RuntimeHost {
  return new RuntimeHost({
    store,
    discoverSessions: discovery,
    exportDirectory: () => join(userData, 'exports'),
    nativeTranscriptPath,
    createRuntime: (provider) => new FakeRuntime(provider),
    prepareProviderHome: (provider, profileId) =>
      join(userData, 'provider-homes', 'default', profileId, provider),
    providerHomePath: (provider, profileId) =>
      join(userData, 'provider-homes', 'default', profileId, provider),
    resolveCwd: (sessionId, requested) => requested ?? join(dir, 'scratch', sessionId),
    newSessionId: () => {
      const id = `sess_found_${String(allocated.length + 1)}`
      allocated.push(id)
      return id
    },
    announce: (change) => {
      announced.push(change)
      onAnnounce(change)
    },
    readProviderConfig: (_provider, home) => ({
      home,
      homeEnv: 'CLAUDE_CONFIG_DIR',
      model: 'file-based',
      authNote: null,
      files: [],
    }),
  })
}

/** A Codex thread as discovery reports it; the file it names need not exist for the row. */
const aThread = (id: string, changes: Partial<DiscoveredSession> = {}): DiscoveredSession => ({
  provider: 'codex',
  sessionId: id,
  cwd: `/work/${id}`,
  profileId: 'default',
  updatedAt: 1_700_000_000_000,
  createdAt: 1_690_000_000_000,
  path: join(dir, 'nowhere', `${id}.jsonl`),
  ...changes,
})

/** Every recorded row, as the columns a scan writes. */
const rows = () =>
  db
    .prepare(
      `SELECT id, provider, external_ref AS ref, cwd, profile_id AS profile,
              created_at AS createdAt, updated_at AS updatedAt, adopted_at AS adoptedAt,
              child_descent AS descent
         FROM provider_session ORDER BY id`,
    )
    .all()

/** The announcements that said conversations moved. */
const conversationsAnnounced = () => announced.filter((one) => one.what === 'conversations')

describe('a scan records each discovered conversation as one row', () => {
  it('🔴 a second scan of the same conversations keeps every row as it was: same id, ref, folder, profile and times', async () => {
    let found = [aThread('t-1'), aThread('t-2', { child: { parentSessionId: 't-1', depth: 1 } })]
    const host = aHost(() => ({ found, skipped: [] }))

    expect(await host.adoptSessions()).toMatchObject({
      found: 2,
      adopted: 2,
      alreadyKnown: 0,
      descentsLearned: 1,
      named: 0,
    })
    const first = rows()
    expect(first).toHaveLength(2)

    // The same two again, unchanged: nothing written, nothing counted as new.
    found = [aThread('t-1'), aThread('t-2', { child: { parentSessionId: 't-1', depth: 1 } })]
    expect(await host.adoptSessions()).toMatchObject({
      found: 2,
      adopted: 0,
      alreadyKnown: 2,
      descentsLearned: 0,
      named: 0,
    })
    expect(rows()).toEqual(first)
    await host.closeAll()
  })

  it('⚑ a newer time alone moves the row and learns no descent; a descent learned later is counted', async () => {
    let found = [aThread('t-1')]
    const host = aHost(() => ({ found, skipped: [] }))
    await host.adoptSessions()
    const [before] = rows() as { id: string; updatedAt: number; descent: string | null }[]

    found = [aThread('t-1', { updatedAt: 1_800_000_000_000 })]
    expect(await host.adoptSessions()).toMatchObject({ alreadyKnown: 1, descentsLearned: 0 })
    const [timed] = rows() as (typeof before)[]
    expect(timed).toMatchObject({ id: before!.id, updatedAt: 1_800_000_000_000, descent: null })

    found = [aThread('t-1', { updatedAt: 1_800_000_000_000, child: { depth: 2 } })]
    expect(await host.adoptSessions()).toMatchObject({ alreadyKnown: 1, descentsLearned: 1 })
    const [descended] = rows() as (typeof before)[]
    expect(descended?.id).toBe(before!.id)
    expect(JSON.parse(descended!.descent ?? 'null')).toMatchObject({ depth: 2 })
    await host.closeAll()
  })

  it('⚑ one scan of a known, a new and a descended conversation counts each by what the store did', async () => {
    let found = [aThread('t-1')]
    const host = aHost(() => ({ found, skipped: [] }))
    await host.adoptSessions()

    found = [aThread('t-1'), aThread('t-new'), aThread('t-child', { child: { depth: 1 } })]
    expect(await host.adoptSessions()).toMatchObject({
      found: 3,
      adopted: 2,
      alreadyKnown: 1,
      descentsLearned: 1,
      named: 0,
    })
    expect(rows()).toHaveLength(3)
    await host.closeAll()
  })
})

describe('the scan announces its rows after they are written, before the catch-up', () => {
  /** A Claude transcript, filed where Claude files it, so the catch-up has a file to import. */
  function writeClaudeTranscript(sessionId: string, cwd: string): void {
    const home = join(userData, 'provider-homes', 'default', 'default', 'claude')
    const project = join(home, 'projects', claudeProjectDirName(cwd))
    mkdirSync(project, { recursive: true })
    const records = [
      { type: 'user', sessionId, cwd, message: { role: 'user', content: 'hello' } },
      { type: 'assistant', sessionId, cwd, message: { role: 'assistant', content: 'hi' } },
    ]
    writeFileSync(
      join(project, `${sessionId}.jsonl`),
      records.map((record) => JSON.stringify(record)).join('\n') + '\n',
    )
  }

  it('🔴 at the announcement the new row is recorded and its transcript not yet imported; after the scan it is', async () => {
    writeClaudeTranscript('claude-found-1', '/work/found')
    const seen: { what: string; recorded: number; eventsOfIt: number }[] = []
    const host = aHost(
      () => discoverEveryHomeIn(userData),
      ({ what }) => {
        const recorded = store.resumable().filter((one) => one.adoptedAt !== null)
        seen.push({
          what,
          recorded: recorded.length,
          eventsOfIt: recorded[0] === undefined ? -1 : store.events(recorded[0].sessionId).length,
        })
      },
    )

    const report = await host.adoptSessions()

    expect(report).toMatchObject({ adopted: 1, imported: 1 })
    expect(seen.filter((one) => one.what === 'conversations')).toEqual([
      { what: 'conversations', recorded: 1, eventsOfIt: 0 },
    ])
    const [adopted] = store.resumable()
    expect(store.events(adopted!.sessionId).length).toBeGreaterThan(0)
    await host.closeAll()
  })

  it('⛔ a scan that records and names nothing announces nothing', async () => {
    const found = [aThread('t-1')]
    const host = aHost(() => ({ found, skipped: [] }))
    await host.adoptSessions()
    announced = []

    expect(await host.adoptSessions()).toMatchObject({ adopted: 0, named: 0 })
    expect(conversationsAnnounced()).toEqual([])
    await host.closeAll()
  })
})

describe('a scan’s writes stand or fail one at a time', () => {
  /** A Claude conversation discovery found, named after the id a launch of ours asked for. */
  const aClaudeLaunch = (id: string): DiscoveredSession => ({
    ...aThread(id),
    provider: 'claude',
  })
  /** A launch of ours that never got its ref: a row with no ref, launched as `id`. */
  const aRowLaunchedAs = (id: string) =>
    store.create({
      id: `row-${id}`,
      provider: 'claude',
      cwd: `/work/${id}`,
      profileId: 'default',
      approvalMode: 'ask',
      launchedAs: id,
    })
  /** The order the four store writes happened in. */
  function watched(): string[] {
    const order: string[] = []
    for (const name of ['findByProviderRef', 'nameItsLaunch', 'refreshAdopted', 'adopt'] as const) {
      const native = store[name].bind(store) as (...args: unknown[]) => unknown
      vi.spyOn(store, name).mockImplementation(((...args: unknown[]) => {
        order.push(name)
        return native(...args)
      }) as never)
    }
    return order
  }

  it('⚑ a launch of ours that is not running is named before it is refreshed, and allocates no id', async () => {
    aRowLaunchedAs('t-1')
    const host = aHost(() => ({ found: [aClaudeLaunch('t-1')], skipped: [] }))
    const order = watched()

    expect(await host.adoptSessions()).toMatchObject({ adopted: 0, alreadyKnown: 1, named: 1 })
    expect(order).toEqual(['findByProviderRef', 'nameItsLaunch', 'refreshAdopted'])
    expect(allocated).toEqual([])
    expect(store.find('row-t-1')?.ref.sessionId).toBe('t-1')
    expect(rows()).toHaveLength(1)
    await host.closeAll()
  })

  it('⚑ a known row this app is running is not named, and is still refreshed', async () => {
    let found: DiscoveredSession[] = []
    const host = aHost(() => ({ found, skipped: [] }))
    const live = await host.createSession(
      { provider: 'claude', profileId: 'default', cwd: join(dir, 'live-work') },
      new NullSink(),
    )
    const ref = store.find(live.sessionId)?.ref
    if (ref === undefined || ref === null) throw new Error('the live session has a ref')
    // The live session took its own id; only what the scan asks for counts from here.
    allocated = []
    found = [{ ...aClaudeLaunch(ref.sessionId), cwd: ref.cwd, updatedAt: 1_800_000_000_000 }]
    const name = vi.spyOn(store, 'nameItsLaunch')
    const refresh = vi.spyOn(store, 'refreshAdopted')

    expect(await host.adoptSessions()).toMatchObject({ adopted: 0, alreadyKnown: 1, named: 0 })
    expect(name).not.toHaveBeenCalled()
    expect(refresh.mock.calls).toEqual([[live.sessionId, 1_800_000_000_000, undefined]])
    expect(allocated).toEqual([])
    await host.closeAll()
  })

  it('🔴 a name already written stands when the refresh after it fails, and the next scan refreshes it afresh', async () => {
    aRowLaunchedAs('t-1')
    const host = aHost(() => ({ found: [aClaudeLaunch('t-1')], skipped: [] }))
    const cause = new Error('fictional refresh failed after naming')
    const refresh = vi.spyOn(store, 'refreshAdopted').mockImplementationOnce(() => {
      throw cause
    })

    await expect(host.adoptSessions()).rejects.toBe(cause)
    expect(store.find('row-t-1')?.ref.sessionId).toBe('t-1')
    expect(conversationsAnnounced()).toEqual([])

    expect(await host.adoptSessions()).toMatchObject({ alreadyKnown: 1, named: 0 })
    expect(refresh).toHaveBeenCalledTimes(2)
    await host.closeAll()
  })

  it('🔴 a refresh that fails takes back its own writes, keeps the rows written before it, and publishes nothing', async () => {
    let found = [aThread('t-1')]
    const host = aHost(() => ({ found, skipped: [] }))
    await host.adoptSessions()
    const [before] = rows() as { id: string; updatedAt: number }[]
    // The descent is written after the newer time, so a refusal there leaves the time to be taken back.
    db.exec(
      `CREATE TRIGGER fictional_refuse_descent BEFORE UPDATE OF child_descent ON provider_session
       BEGIN SELECT RAISE(ABORT, 'fictional descent refused'); END`,
    )
    announced = []

    found = [
      aThread('t-earlier'),
      aThread('t-1', { updatedAt: 1_800_000_000_000, child: { depth: 1 } }),
    ]
    await expect(host.adoptSessions()).rejects.toThrow('fictional descent refused')

    const after = rows() as { id: string; ref: string; updatedAt: number; descent: string | null }[]
    expect(after.map((one) => JSON.parse(one.ref).sessionId).sort()).toEqual(['t-1', 't-earlier'])
    expect(after.find((one) => one.id === before!.id)).toMatchObject({
      updatedAt: before!.updatedAt,
      descent: null,
    })
    expect(conversationsAnnounced()).toEqual([])
    await host.closeAll()
  })

  it('⛔ a lookup that fails writes nothing, allocates no id and announces nothing', async () => {
    const host = aHost(() => ({ found: [aThread('t-1')], skipped: [] }))
    const cause = new Error('fictional lookup failed')
    vi.spyOn(store, 'findByProviderRef').mockImplementationOnce(() => {
      throw cause
    })
    const name = vi.spyOn(store, 'nameItsLaunch')
    const refresh = vi.spyOn(store, 'refreshAdopted')
    const adopt = vi.spyOn(store, 'adopt')

    await expect(host.adoptSessions()).rejects.toBe(cause)
    expect([name, refresh, adopt].map((one) => one.mock.calls.length)).toEqual([0, 0, 0])
    expect(allocated).toEqual([])
    expect(rows()).toEqual([])
    expect(conversationsAnnounced()).toEqual([])
    await host.closeAll()
  })

  it('⛔ a naming that fails is not followed by a refresh or a new row', async () => {
    aRowLaunchedAs('t-1')
    const host = aHost(() => ({ found: [aClaudeLaunch('t-1')], skipped: [] }))
    const cause = new Error('fictional name failed')
    vi.spyOn(store, 'nameItsLaunch').mockImplementationOnce(() => {
      throw cause
    })
    const refresh = vi.spyOn(store, 'refreshAdopted')
    const adopt = vi.spyOn(store, 'adopt')

    await expect(host.adoptSessions()).rejects.toBe(cause)
    expect(store.find('row-t-1')).toBeNull()
    expect(refresh).not.toHaveBeenCalled()
    expect(adopt).not.toHaveBeenCalled()
    await host.closeAll()
  })

  it('🔴 a row written earlier in the scan stands when a later one fails, and nothing is announced', async () => {
    const host = aHost(() => ({ found: [aThread('t-1'), aThread('t-2')], skipped: [] }))
    const cause = new Error('fictional adopt failed')
    const native = store.adopt.bind(store)
    vi.spyOn(store, 'adopt').mockImplementation((record) => {
      if (record.sessionId === 't-2') throw cause
      native(record)
    })

    await expect(host.adoptSessions()).rejects.toBe(cause)
    expect(store.resumable().map((one) => one.ref.sessionId)).toEqual(['t-1'])
    expect(conversationsAnnounced()).toEqual([])
    await host.closeAll()
  })
})
