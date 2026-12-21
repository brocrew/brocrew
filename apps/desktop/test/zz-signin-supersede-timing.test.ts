import { RecordingSink, fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'
import { pollUntil } from './helpers/test-timing'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type SessionHandle } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { RuntimeHost } from './helpers/test-host'

/**
 * 147 · A session that follows the machine account — the host half.
 *
 * **The ruling these tests pin, so a later reader does not have to reconstruct it.** The machine
 * credential moving means this child is holding one the machine has moved on from. The only route to
 * a new one is a new child, and the app does NOT take that route on a person's behalf when they are
 * the one asking: a resume settles every open card, forgets this session's `sessionGrants`, and
 * cannot carry `ultracode` at all. So the person's turn is refused, the state is published, and they
 * press the button. ⚑ What is already held for the conversation is not thrown away: this app
 * reopens it on the current sign-in once nothing would be lost. What is asserted here is that the
 * refusal lands at the turn boundary and *only* at the turn boundary — nothing is interrupted,
 * nothing is closed, and nothing is thrown away.
 */

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

const waitFor = (predicate: () => boolean, what: string, timeoutMs = 20_000) =>
  pollUntil(predicate, what, { timeoutMs, intervalMs: 5 })

/**
 * A stand-in for the adapter's own credential watch, with the same two properties that matter: it
 * LATCHES, and looking costs something (so the count tells us where the host looks).
 *
 * ⚠️ **`check` is asynchronous, like the thing it stands in for** (149). The real one shells out to
 * `security`, and 148 H4 is that it used to do so on the calling thread; a synchronous double could
 * not catch a host that awaited it in the wrong place — or failed to await it at all.
 */
class Watch {
  moved = false
  latched = false
  looks = 0
  /** Set to have the credential move DURING an interrupt — the 148 M1 window, on demand. */
  movesOnInterrupt = false
  /** Set to have a reopen read the current sign-in, as a reopen after one change does. */
  reopenReadsCurrent = false

  async check(): Promise<boolean> {
    this.looks++
    if (this.moved) this.latched = true
    return this.latched
  }
}

/** `FakeRuntime`, with every handle it hands out wired to `watch` (Codex-shaped handles have none). */
class WatchedRuntime extends FakeRuntime {
  constructor(
    provider: Parameters<typeof FakeRuntime.prototype.start> extends never
      ? never
      : ConstructorParameters<typeof FakeRuntime>[0],
    private readonly watch: Watch,
    /** ⚑ What the provider issued, shared by every runtime of a test, so a reopen can resume. */
    sessions: FakeProviderSessions,
  ) {
    super(provider, { sessions })
  }

  private wire<T extends SessionHandle>(handle: T): T {
    Object.defineProperty(handle, 'signInSuperseded', {
      get: () => this.watch.latched,
      configurable: true,
    })
    Object.defineProperty(handle, 'checkSignIn', {
      value: async () => this.watch.check(),
      configurable: true,
    })
    // The 148 M1 fixture: `sendInterrupting` checks, then awaits an interrupt — for at most the
    // host's interrupt wait since 709 — and up to five seconds of `waitForIdle` before it sends. This is what puts a credential move inside that window.
    const interrupt = handle.interrupt.bind(handle)
    Object.defineProperty(handle, 'interrupt', {
      value: async () => {
        if (this.watch.movesOnInterrupt) this.watch.moved = true
        return interrupt()
      },
      configurable: true,
    })
    return handle
  }

  override async start(
    ...args: Parameters<FakeRuntime['start']>
  ): ReturnType<FakeRuntime['start']> {
    return this.wire(await super.start(...args))
  }

  override async resume(
    ...args: Parameters<FakeRuntime['resume']>
  ): ReturnType<FakeRuntime['resume']> {
    if (this.watch.reopenReadsCurrent) {
      this.watch.moved = false
      this.watch.latched = false
    }
    return this.wire(await super.resume(...args))
  }
}

describe('147 — a turn is not taken on a sign-in that has been replaced', () => {
  let userData: string
  let db: AppDatabase
  let host: RuntimeHost
  let sink: RecordingSink
  let watch: Watch

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-signin-'))
    watch = new Watch()
    const sessions = new FakeProviderSessions()
    let counter = 0
    // ⚠️ **A real (temp-file) ledger, because the reconnect tests need one** (149).
    // `attachHeldSession` refuses to hand back a session whose ROW it cannot find — a live session
    // with no row should be impossible, so it declines rather than inventing one — and the null store
    // finds nothing. With it, the 148 H5 tests would have passed over an attach that never happened.
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    host = new RuntimeHost({
      store: createSessionStore(db),
      ...neutralHostDeps(() => userData),
      createRuntime: (provider) => new WatchedRuntime(provider, watch, sessions),
      prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
      providerHomePath: (provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: (provider, home) => ({
        ...fixtureProviderConfig(provider, home),
        homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
      }),
    })
    sink = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  async function session(): Promise<string> {
    const created = await host.createSession({ provider: 'claude' }, sink)
    return created.sessionId
  }

  /**
   * What a renderer that has lost its list is handed back (100) — the reload path, by its own name.
   *
   * The same call `SessionStore.attachOpen` makes when a window is built, including the one Vite's
   * HMR builds after disposing the last. Used here both to reconnect and to ask what a session
   * currently discloses, because that is exactly what a surface reads.
   */
  function handedBack(sessionId: string, into: RecordingSink) {
    return host.attachOpenSessions(into).find((handed) => handed.sessionId === sessionId) ?? null
  }

  /** The turn `FakeRuntime` parks on a permission card — a session with a card genuinely open. */
  async function sessionOnACard(): Promise<string> {
    const id = await session()
    await host.send(id, 'the first thing', sink)
    await waitFor(() => sink.types().includes('permission_request'), 'the card the turn parks on')
    return id
  }

  const userTurns = (): number => sink.events().filter((event) => event.type === 'user_turn').length

  /**
   * The words went in once, on the life this app reopened, and never on the one before: the reopen
   * happened, and no turn was taken on the old life after the `turnsBefore` it already had.
   */
  const wentInOnlyAfterTheReopen = (turnsBefore: number): void => {
    const types = sink.types()
    const reopenedAt = types.indexOf('reopened')
    expect(reopenedAt, 'this app reopened it').toBeGreaterThanOrEqual(0)
    expect(
      types.slice(0, reopenedAt).filter((type) => type === 'user_turn'),
      'no turn on the old life',
    ).toHaveLength(turnsBefore)
    expect(types.slice(reopenedAt).filter((type) => type === 'user_turn')).toHaveLength(1)
  }

  /**
   * A conversation this app reopened for what it held, whose reopened life holds a moved sign-in too
   * (every handle's watch stays latched): the loop guard, where a person's words are refused.
   */
  async function aReopenThatDidNotHelp(): Promise<string> {
    const id = await sessionOnACard()
    expect((await host.queueMessage(id, 'and then this', sink)).outcome).toBe('queued')
    const looked = watch.looks
    watch.moved = true
    const card = sink.events().find((event) => event.type === 'permission_request')
    await host.respondPermission(id, (card as { id: string }).id, { outcome: 'deny' }, sink)
    await waitFor(() => sink.types().includes('reopened'), 'this app to reopen it')
    await waitFor(() => watch.looks >= looked + 2, 'the reopened life to look at the sign-in')
    await new Promise((resolve) => setTimeout(resolve, 20))
    return id
  }

  it.each(Array.from({ length: 40 }, (_, i) => i))('timing run %i', async (run) => {
    const t0 = Date.now()
    const at = (what: string) => console.info(`SIGNIN_TIMING run=${run} ${what} +${Date.now() - t0}ms`)
    const id = await session()
    watch.moved = true
    watch.reopenReadsCurrent = true

    at('created')
    await host.send(id, 'carry on', sink)
    at('send returned')

    await waitFor(() => userTurns() === 1, 'the message to go in on the reopened life')
    at('user_turn seen')
    wentInOnlyAfterTheReopen(0)
    expect(sink.events().filter((event) => event.type === 'reopened')).toEqual([
      { type: 'reopened', because: 'the-sign-in-moved-on' },
    ])
    expect(sink.events().filter((event) => event.type === 'message_unqueued')).toMatchObject([
      { reason: 'sent', text: 'carry on' },
    ])
  }, 60_000)
})
