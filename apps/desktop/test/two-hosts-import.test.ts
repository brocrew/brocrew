import { fixtureHostDeps } from './lib/host-fixture'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import { claudeProjectDirName } from '@brobot2/runtime/claude'
import type { Provider } from '@brobot2/shared'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { nativeTranscriptPath } from '../src/main/archive/native-file'
import { deriveLedger } from '../src/main/archive/derive-ledger'
import { linesOf } from './helpers/provider-lines'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { ImportedRecording } from '../src/shared/runtime-ipc'

const here = dirname(fileURLToPath(import.meta.url))
const CLAUDE_FIXTURE = join(here, 'fixtures/claude-transcript.jsonl')
const migrations = join(here, '../src/main/db/migrations')
const ID = 'sess_child'

describe('one ledger, two hosts, one import', () => {
  let dir: string
  let db: AppDatabase
  let store: SessionStore
  let hostA: RuntimeHost
  let hostB: RuntimeHost
  /** Host B's press, made from inside host A's import. Null until A gets that far. */
  let pressedByB: Promise<ImportedRecording> | null
  /** How many times host B got as far as looking for the transcript. */
  let bReachedTheHome: number
  let heldPath: Promise<string | null> | undefined

  /** Everything a host needs, minus the one seam each test wants to reach into. */
  const deps = (
    lookUp: typeof nativeTranscriptPath,
  ): Parameters<typeof RuntimeHost.create>[0] => fixtureHostDeps({
    store,
    discoverSessions: NO_DISCOVERY,
    nativeTranscriptPath: (provider, home, ref) => heldPath ?? lookUp(provider, home, ref),
    exportDirectory: () => join(dir, 'exports'),
    createRuntime: (provider: Provider) => new FakeRuntime(provider),
    prepareProviderHome: (provider, profileId) => homeOf(provider, profileId),
    providerHomePath: (provider, profileId) => join(dir, 'homes', profileId ?? 'none', provider),
    resolveCwd: (sessionId, requested) => requested ?? join(dir, 'scratch', sessionId),
    newSessionId: () => `sess_${Math.floor(1)}`,
    readProviderConfig: (provider, home) => ({
      home,
      homeEnv: 'X',
      model: 'm',
      authNote: null,
      files: [],
    }),
  })

  const homeOf = (provider: Provider, profileId: string): string =>
    join(dir, 'homes', profileId, provider)

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'brobot2-two-hosts-'))
    db = openDatabase(join(dir, 'db.sqlite'))
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    pressedByB = null
    bReachedTheHome = 0
    heldPath = undefined

    // Host B is built first so host A's seam can name it.
    hostB = await RuntimeHost.create(
      deps((provider, home, ref) => {
        bReachedTheHome += 1
        return nativeTranscriptPath(provider, home, ref)
      }),
    )
    hostA = await RuntimeHost.create(
      deps((provider, home, ref) => {
        // Inside A's import, after its claim and before it reads a byte, B presses Import.
        if (pressedByB === null) pressedByB = hostB.importRecordedSession(ID)
        return nativeTranscriptPath(provider, home, ref)
      }),
    )
  })

  afterEach(async () => {
    await hostA.closeAll()
    await hostB.closeAll()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  /** An app-owned adopted row: found in a home we provisioned, so it carries a profile. */
  function adoptChild(): void {
    store.adopt({
      id: ID,
      provider: 'claude',
      sessionId: `${ID}-thread`,
      cwd: join(dir, 'work'),
      profileId: 'default',
      updatedAt: 2_000,
      createdAt: 1_000,
      child: { parentSessionId: 'parent-thread', depth: 1, nickname: 'Turing' },
    })
  }

  /** The conversation, in the home this app provisioned for it. */
  function plantOwnTranscript(): void {
    const projectDir = join(
      homeOf('claude', 'default'),
      'projects',
      claudeProjectDirName(join(dir, 'work')),
    )
    mkdirSync(projectDir, { recursive: true })
    writeFileSync(join(projectDir, `${ID}-thread.jsonl`), readFileSync(CLAUDE_FIXTURE, 'utf8'))
  }

  it.each(['file', 'missing', 'failed', 'stopped', 'changed-ref', 'now-live'] as const)(
    'owns a native lookup and uses current import facts after its acknowledgement (%s)',
    async (ending) => {
      if (ending === 'now-live') {
        const runtime = new FakeRuntime('claude')
        const started = await runtime.start({
          cwd: join(dir, 'work'), providerHome: homeOf('claude', 'default'),
        })
        await started.close()
        store.adopt({
          id: ID, provider: 'claude', sessionId: started.ref.sessionId,
          cwd: started.ref.cwd, profileId: 'default',
          updatedAt: 2_000, createdAt: 1_000,
        })
        const projectDir = join(
          homeOf('claude', 'default'), 'projects', claudeProjectDirName(started.ref.cwd),
        )
        mkdirSync(projectDir, { recursive: true })
        writeFileSync(
          join(projectDir, `${started.ref.sessionId}.jsonl`), readFileSync(CLAUDE_FIXTURE, 'utf8'),
        )
        await hostA.closeAll()
        hostA = await RuntimeHost.create({
          ...deps((provider, home, ref) => {
            if (pressedByB === null) pressedByB = hostB.importRecordedSession(ID)
            return nativeTranscriptPath(provider, home, ref)
          }),
          createRuntime: () => runtime,
        })
      } else {
        adoptChild()
        plantOwnTranscript()
      }
      const source = store.find(ID)!
      const path = await nativeTranscriptPath('claude', homeOf('claude', 'default'), source.ref)
      expect(path).not.toBeNull()
      let acknowledge!: (path: string | null) => void
      let reject!: (cause: unknown) => void
      heldPath = new Promise<string | null>((yes, no) => {
        acknowledge = yes
        reject = no
      })
      const importing = hostA.importRecordedSession(ID)
      let settled = false
      void importing.then(
        () => { settled = true },
        () => { settled = true },
      )
      let drained = false
      let draining: Promise<void> | undefined
      let resumed = false
      const sink = {
        ownerId: 'fictional-import-window', alive: true, aPersonIsBehindIt: true,
        send: () => {}, sendLiveness: () => {},
      }
      try {
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(settled).toBe(false)
        expect([...hostA.workInFlight()]).toContain(ID)
        expect(store.ledgerStatus(ID).present).toBe(false)
        expect(store.events(ID)).toEqual([])
        expect((await hostB.importRecordedSession(ID)).outcome).toBe('in-use')
        expect(bReachedTheHome).toBe(0)
        if (ending === 'stopped') {
          hostA.stopSweeping()
          draining = hostA.drainArchiveWork().then(() => { drained = true })
          await new Promise<void>((resolve) => setImmediate(resolve))
          expect(drained).toBe(false)
          expect(db.open).toBe(true)
        }
        if (ending === 'changed-ref') {
          db.prepare('UPDATE provider_session SET external_ref = ? WHERE id = ?').run(
            JSON.stringify({ ...source.ref, sessionId: 'fictional-replacement-thread' }), ID,
          )
        }
        if (ending === 'now-live') {
          await hostA.resumeSession(ID, sink)
          resumed = true
        }
        if (ending === 'failed') reject(new Error('fictional native import lookup failed'))
        else acknowledge(ending === 'missing' ? null : path)
        const result = await importing
        expect(result.outcome).toBe({
          file: 'imported', missing: 'skipped', failed: 'failed', stopped: 'stopped',
          'changed-ref': 'skipped', 'now-live': 'in-use',
        }[ending])
        if (ending !== 'file' && ending !== 'now-live') {
          expect(store.ledgerStatus(ID).present).toBe(false)
          expect(store.events(ID)).toEqual([])
        }
        if (ending === 'file') expect(store.ledgerStatus(ID).present).toBe(true)
        if (ending === 'failed') expect(result.note).toContain('fictional native import lookup failed')
        if (draining !== undefined) {
          await draining
          expect(drained).toBe(true)
        }
        if (ending === 'missing' || ending === 'failed') {
          heldPath = undefined
          expect((await hostA.importRecordedSession(ID)).outcome).toBe('imported')
          expect(store.ledgerStatus(ID).present).toBe(true)
        }
      } finally {
        acknowledge(path)
        heldPath = undefined
        await Promise.allSettled([importing, ...(draining === undefined ? [] : [draining])])
        if (resumed) await hostA.close(ID, sink)
      }
    },
  )

  it('admits exactly one claimant, and the other is told the work is in flight', async () => {
    adoptChild()
    plantOwnTranscript()
    expect(store.recorded()[0]?.hasTranscript, 'the fixture must start with nothing to read').toBe(
      false,
    )

    const fromA = await hostA.importRecordedSession(ID)
    const fromB = await pressedByB

    expect(pressedByB, 'host B never pressed Import — nothing was contended').not.toBeNull()
    expect([fromA.outcome, fromB?.outcome].sort()).toEqual(['imported', 'in-use'].sort())
    expect(fromB?.note, 'the loser must say what it saw, not fail').toContain('open right now')
    expect(bReachedTheHome, 'the refused host archived and derived regardless').toBe(0)

    const whole = store.events(ID)
    expect(whole.length).toBeGreaterThan(0)
    expect(store.ledgerStatus(ID).present).toBe(true)
    expect(store.ledgerStatus(ID).derived).not.toBe('rebuilding')

    // Uncontended, a second press finds the work done.
    const again = await hostB.importRecordedSession(ID)
    expect(again.outcome).toBe('skipped')
    expect(store.events(ID)).toHaveLength(whole.length)
  })

  it('the flip reports whether it flipped, and both answers are distinguishable', async () => {
    adoptChild()
    const mine = store.beginGeneration(ID)
    const theirs = store.beginGeneration(ID)
    expect(theirs, 'the second open must replace the first').toBeGreaterThan(mine)

    expect(
      store.promoteGeneration(ID, mine, { normalizerVersion: 1, derivedThrough: 0 }),
      'a promotion of a generation nobody is holding must say it flipped nothing',
    ).toBe(false)
    expect(
      store.promoteGeneration(ID, theirs, { normalizerVersion: 1, derivedThrough: 0 }),
      'and the holder’s promotion must still flip',
    ).toBe(true)
  })

  it('a derive whose promotion is refused says `superseded` and leaves the reader whole', async () => {
    adoptChild()
    plantOwnTranscript()
    const archived = await hostB.importRecordedSession(ID)
    expect(archived.outcome, 'the fixture needs a real projection behind it').toBe('imported')
    const wasReadable = store.events(ID).length
    expect(wasReadable).toBeGreaterThan(0)

    // Replace the marker after the derive's own beginGeneration, via the per-batch cancel check.
    let replaced = false
    const lines = readFileSync(CLAUDE_FIXTURE, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
    const outcome = await deriveLedger(store, ID, 'claude', linesOf(lines), {
      fallbackAt: 1_000,
      rebuild: true,
      cancelled: () => {
        if (!replaced && store.ledgerStatus(ID).derived === 'rebuilding') {
          replaced = true
          store.beginGeneration(ID) // somebody else's derive, opening its own
        }
        return false
      },
    })

    expect(replaced, 'the marker was never replaced — the derive promoted its own generation').toBe(
      true,
    )
    expect(outcome, 'a derive whose promotion was refused reported success').toBe('superseded')
    expect(store.events(ID)).toHaveLength(wasReadable)
    expect(store.ledgerStatus(ID).present).toBe(true)
  })
})
