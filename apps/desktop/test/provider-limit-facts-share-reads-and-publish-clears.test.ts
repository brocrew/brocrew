import { neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { LimitsReadEngine } from '../src/main/db/limits-read-engine'
import { LimitsReaderLifetime } from '../src/main/database/limits-reader-lifetime'
import { FakeLimitsWorker } from './helpers/fake-limits-worker'
import type { LimitsReadResult } from '../src/main/database/limits-read-protocol'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import type { KeptAccounts } from '../src/main/providers/claude/account-record'
import { NO_CUTS_KEPT } from '../src/main/turns-the-app-cut-file'
import { CurrentProviderLimitFacts } from '../src/main/runtime/current-provider-limit-facts'
import { resourcesRoot } from '../src/main/resources/resources'
import {
  RuntimeHost,
  THE_APP_ITSELF,
  type TestHostDeps as RuntimeHostDeps,
} from './helpers/test-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import type { RuntimeStatesMessage, SessionLivenessMessage } from '../src/shared/runtime-ipc'
import { ProviderDouble, anOpenGate } from './lib/provider-double'

const AT = Date.UTC(2026, 9, 8, 10)
const UNKNOWN = 'claude is rate-limited (five_hour)'
const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

/** A limits worker that reads from the test's own engine when told, and closes it as it exits. */
class DeferredLimitsReader extends FakeLimitsWorker {
  private stopped = false
  constructor(private readonly engine: LimitsReadEngine) {
    super()
  }
  finish(): LimitsReadResult {
    const captured = this.capture()
    captured.release()
    return captured.result
  }
  capture() {
    const input = this.pending
    if (input === null) throw new Error('No fictional native read was selected')
    const result = this.engine.read(input)
    return { result, release: () => this.answer(result) }
  }
  override died(code = 1): void {
    if (!this.stopped) {
      this.stopped = true
      this.engine.close()
    }
    super.died(code)
  }
}

class Watching extends RecordingSink {
  override readonly ownerId = sinkOwnerId({ id: 991 })
}

async function eventually(ready: () => boolean): Promise<void> {
  for (let n = 0; n < 200; n++) {
    if (ready()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('fictional host did not publish the expected provider fact')
}

const drain = async (): Promise<void> => {
  for (let n = 0; n < 4; n++) await new Promise<void>((resolve) => setImmediate(resolve))
}

describe('provider facts use existing reads and existing live carriers', () => {
  it('another account expiry does not retire a longer conversation fact or hold', () => {
    const facts = new CurrentProviderLimitFacts()
    const life = {}
    facts.begin('fern-expiry', life, 'claude', true, 'fern-account')
    facts.observe(
      'fern-expiry',
      life,
      'claude',
      { type: 'error', message: UNKNOWN, fatal: false },
      AT - 10,
    )
    const wall = {
      provider: 'claude' as const,
      window: 'five_hour',
      standing: 'stopped' as const,
      resetsAt: AT + 120_000,
      at: AT - 5,
      said: UNKNOWN,
      account: 'fern-account',
    }
    facts.prepare(
      {
        walk: 'every-provider-wall-recently-recorded',
        rows: [wall, { ...wall, account: 'willow-account', resetsAt: AT + 1_000 }],
        ledgers: 1,
        rowsUnread: 0,
      },
      AT,
    )
    facts.gate('claude', AT + 120_000, AT)
    facts.expire(AT + 1_001)
    expect(facts.block('fern-expiry', life, 'claude', false, false, AT + 1_001)).toEqual({
      status: 'current',
      value: { provider: 'claude', resetsAt: AT + 120_000 },
    })
    expect(facts.hold('claude', false, AT + 1_001, 'fern-account')).toEqual({
      status: 'current',
      value: { is: 'provider-limit', provider: 'claude', resetsAt: AT + 120_000 },
    })
    expect(facts.nextChange(AT + 1_001)).toBe(AT + 120_000)
    expect(facts.block('fern-expiry', life, 'claude', false, false, AT + 120_001)).toEqual({
      status: 'unavailable',
    })
  })

  it('resolving a life identity retires history confirmed under the unknown-account fallback', () => {
    const facts = new CurrentProviderLimitFacts()
    const life = {}
    facts.begin('fern-history', life, 'claude', true)
    facts.observe(
      'fern-history',
      life,
      'claude',
      {
        type: 'error',
        message: UNKNOWN,
        fatal: false,
      },
      AT - 10,
    )
    const wall = {
      provider: 'claude' as const,
      window: 'five_hour',
      standing: 'stopped' as const,
      resetsAt: AT + 120_000,
      at: AT - 5,
      said: UNKNOWN,
      account: 'willow-account',
    }
    const walk = {
      walk: 'every-provider-wall-recently-recorded' as const,
      rows: [wall],
      ledgers: 1,
      rowsUnread: 0,
    }
    facts.prepare(walk, AT)
    expect(facts.lastKnown('fern-history', life, 'claude', false, AT)).toMatchObject({
      resetsAt: AT + 120_000,
    })
    facts.bindAccount('fern-history', life, 'fern-account')
    expect(facts.lastKnown('fern-history', life, 'claude', false, AT)).toBeNull()
    facts.prepare(
      { ...walk, rows: [{ ...wall, account: 'fern-account', resetsAt: AT + 60_000 }] },
      AT + 1,
    )
    expect(facts.lastKnown('fern-history', life, 'claude', false, AT + 1)).toMatchObject({
      resetsAt: AT + 60_000,
    })
  })

  let directory: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let clock: number
  let handles: FakeSessionHandle[]
  let window: Watching
  let states: RuntimeStatesMessage[]
  let serial: number
  let native: DeferredLimitsReader | undefined

  function anotherHost(withReader = false, extra: Partial<RuntimeHostDeps> = {}): RuntimeHost {
    const issued = new FakeProviderSessions()
    const file = join(directory, 'ledger.sqlite')
    if (withReader) native = new DeferredLimitsReader(new LimitsReadEngine(file, () => ++clock))
    const selected = native
    return new RuntimeHost({
      store,
      ...(withReader && selected !== undefined
        ? {
            limitsReader: new LimitsReaderLifetime(file, () => selected),
            limitsWriterStamp: limitsWriterSampler(
              db,
              () => {
                const canRead = store.canReadFreshSnapshot
                if (canRead === undefined)
                  throw new Error('The fictional store must expose cursor ownership')
                return canRead.call(store)
              },
              () => ++clock,
            ),
          }
        : {}),
      ...neutralHostDeps(() => directory),
      resourcesRoot: () => resourcesRoot(directory),
      createRuntime: (provider) => new ProviderDouble(provider, handles, issued, anOpenGate()),
      prepareProviderHome: (provider, profileId) => {
        const home = join(directory, 'homes', profileId ?? 'default', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider) => join(directory, 'homes', provider),
      resolveCwd: (id, requested) => resolveSessionCwd(directory, id, requested),
      newSessionId: () => `sess_fact_${++serial}`,
      now: () => clock,
      statesMoved: (message) => states.push(message),
      readProviderConfig: (_provider, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
      ...extra,
    })
  }

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'brobot-limit-facts-'))
    db = openDatabase(join(directory, 'ledger.sqlite'))
    applyMigrations(db, migrations)
    clock = AT
    serial = 0
    native = undefined
    handles = []
    states = []
    window = new Watching()
    store = createSessionStore(db, () => clock)
    host = anotherHost()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await host.closeAll()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  /** Starts over with agents whose programs name this account; gives the lives the app has kept. */
  async function agentsWithAnAccount(
    withReader: boolean,
    account: () => { email: string } | undefined,
  ) {
    await host.closeAll()
    let kept = NO_CUTS_KEPT
    let accounts: KeptAccounts = {}
    const issued = new FakeProviderSessions()
    host = anotherHost(withReader, {
      createRuntime: (provider) => {
        const runtime = new ProviderDouble(provider, handles, issued, anOpenGate())
        const start = runtime.start.bind(runtime)
        vi.spyOn(runtime, 'start').mockImplementation(async (options) => {
          const handle = await start(options)
          Object.defineProperty(handle, 'account', { value: account })
          return handle
        })
        return runtime
      },
      turnsTheAppCut: {
        read: () => kept,
        write: (value) => {
          kept = value
        },
      },
      accountsKept: {
        read: () => accounts,
        write: (value) => {
          accounts = value
        },
      },
      accountWaitMs: 1000,
    })
    return () => kept.lives
  }

  async function live(approvalMode: 'ask' | 'auto' = 'ask') {
    const created = await host.createSession(
      { provider: 'claude', approvalMode, cwd: directory },
      window,
    )
    const handle = handles.at(-1)
    if (handle === undefined) throw new Error('provider handle was not registered')
    await eventually(() =>
      window.messages.some(
        (row) =>
          row.sessionId === created.sessionId &&
          row.event.type === 'status' &&
          row.event.state === 'idle',
      ),
    )
    await drain()
    return { id: created.sessionId, handle, created }
  }

  const latest = (id: string) =>
    window.livenessMessages.filter((row) => row.sessionId === id).at(-1)?.liveness
  const phase = (id: string) =>
    states
      .flatMap((row) => row.moved)
      .filter((row) => row.conversation === id)
      .at(-1)

  const stoppedAtItsLimit = (resetsAt: number | null) => ({
    providerBlockStatus: 'current',
    providerBlock: { provider: 'claude', resetsAt },
  })

  it('does not promote a worker snapshot after its captured launch identity resolves', async () => {
    const account: { current: { email: string } | undefined } = { current: undefined }
    const lives = await agentsWithAnAccount(true, () => account.current)
    const a = await live()
    host.resumableSessions()
    await eventually(() => native?.calls.length === 1)
    const boundary = host['providerLimitReads']
    const prepare = vi.spyOn(boundary, 'prepareProviderLimitFacts')
    const captured = native!.capture()
    const sample = limitsWriterSampler(
      db,
      () => store.canReadFreshSnapshot?.() === true,
      () => clock,
    )
    const before = sample()!
    account.current = { email: 'fern@example.test' }
    await eventually(() => lives()[a.id]?.identity !== undefined)
    const after = sample()!
    expect(after.totalChanges).toBe(before.totalChanges)
    expect(after.dataVersion).toBe(before.dataVersion)
    captured.release()
    await drain()
    expect(prepare).not.toHaveBeenCalled()
    const fresh = host.readLimitsDisplay()
    await eventually(() => native?.calls.length === 2)
    native!.finish()
    expect(await fresh).toMatchObject({ is: 'read' })
    expect(prepare).toHaveBeenCalledOnce()
  })

  it('keeps ordinary idle state after a normal completion and after a restart without a life', async () => {
    const a = await live('auto')
    await host.send(a.id, 'fictional normal turn', window)
    await eventually(() =>
      window.messages.some(
        (row) =>
          row.sessionId === a.id && row.event.type === 'turn' && row.event.state === 'completed',
      ),
    )
    await drain()
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
    expect(phase(a.id)).toMatchObject({
      state: { is: 'idle' },
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    expect(host.resumableSessions().find((row) => row.sessionId === a.id)).toMatchObject({
      state: { is: 'idle' },
      lastEnding: 'completed',
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    await host.closeAll()
    host = anotherHost(true)
    const reads = vi.spyOn(store, 'providerLimitsSeen')
    const recorded = host.resumableSessions().find((row) => row.sessionId === a.id)
    expect(recorded).toMatchObject({
      state: { is: 'idle' },
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    expect(reads).not.toHaveBeenCalled()
    await eventually(() => native?.calls.length === 1)
    native!.finish()
    await drain()
    expect(host.resumableSessions().find((row) => row.sessionId === a.id)).toMatchObject({
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    expect(reads).not.toHaveBeenCalled()
  })

  it('keeps a never-run recorded agent and an unknown provider on their ordinary state', () => {
    store.create({
      id: 'sess_never_ran',
      provider: 'claude',
      cwd: directory,
      approvalMode: 'ask',
      profileId: 'default',
    })
    const recorded = host.unresumableSessions().find((row) => row.sessionId === 'sess_never_ran')
    expect(recorded).toMatchObject({
      state: { is: 'idle' },
      running: 'not-running',
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    const boundary = host['providerLimitReads']
    expect(boundary.providerBlockDisclosure('unknown-conversation')).toMatchObject({
      providerBlockStatus: 'current',
      providerBlock: null,
    })
  })

  it('does not label an unrelated recording failure as a provider-limit problem', async () => {
    const a = await live()
    const boundary = host['providerLimitReads']
    const write = vi.spyOn(store, 'setApprovalMode').mockImplementation(() => {
      throw new Error('fictional disk full')
    })
    await expect(host.setApprovalMode(a.id, 'auto', window)).rejects.toThrow(/could not save/)
    expect(boundary.providerBlockDisclosure(a.id, 'claude')).toMatchObject({
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    write.mockRestore()
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    await drain()
    expect(boundary.providerBlockDisclosure(a.id, 'claude')).toMatchObject(stoppedAtItsLimit(null))
  })

  it('publishes an own unknown stop after an existing poll, and never borrows it for another idle conversation', async () => {
    const a = await live(),
      b = await live()
    const reads = vi.spyOn(store, 'providerLimitsSeen')
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() =>
      window.messages.some((row) => row.sessionId === a.id && row.event.type === 'error'),
    )
    await drain()
    expect(reads).not.toHaveBeenCalled()
    expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(null))
    host.limitsForAPerson()
    await drain()
    expect(reads).toHaveBeenCalledTimes(1)
    expect(latest(a.id)).toMatchObject({
      providerBlockStatus: 'current',
      providerBlock: { provider: 'claude', resetsAt: null },
    })
    expect(phase(a.id)).toMatchObject({
      providerBlockStatus: 'current',
      providerBlock: { resetsAt: null },
    })
    expect(latest(b.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
    const unchangedState = phase(a.id)?.state
    clock++
    a.handle.simulateProviderLimitClear()
    await eventually(() =>
      window.messages.some(
        (row) => row.sessionId === a.id && row.event.type === 'provider_limit_clear',
      ),
    )
    await drain()
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
    expect(phase(a.id)?.state).toEqual(unchangedState)
    expect(phase(a.id)?.providerBlock).toBeNull()
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('does not rebuild an unaffected idle conversation state on a global limit invalidation', async () => {
    const a = await live(),
      b = await live()
    await drain()
    expect(phase(b.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
    const boundary = host as unknown as { stateMayHaveMoved(id: string): void }
    const moved = vi.spyOn(boundary, 'stateMayHaveMoved')
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    await drain()
    expect(moved.mock.calls.some(([id]) => id === a.id)).toBe(true)
    expect(moved.mock.calls.filter(([id]) => id === b.id)).toHaveLength(0)
    expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(null))
    expect(latest(b.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
  })

  it.each([
    ['named', 60_000],
    ['not named', null],
  ])(
    'says a conversation stopped at its limit, with an end %s, until the limits are read or cannot be',
    async (_which, lasts) => {
      const a = await live()
      const other = await live('auto')
      clock++
      const end = lasts === null ? null : clock + lasts
      const said = end === null ? UNKNOWN : `${UNKNOWN}; resets ${new Date(end).toISOString()}`
      a.handle.simulateError(said, false)
      await eventually(() => window.messages.some((row) => row.event.type === 'error'))
      await drain()
      expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(end))
      expect(phase(a.id)).toMatchObject(stoppedAtItsLimit(end))

      host.limitsForAPerson()
      await drain()
      expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(end))

      // Something else happened to another agent: what was read no longer counts, what was said here does.
      other.handle.simulateError('fictional unrelated diagnostic', false)
      await drain()
      expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(end))
      expect(phase(a.id)).toMatchObject(stoppedAtItsLimit(end))

      vi.spyOn(store, 'providerLimitsSeen').mockImplementationOnce(() => {
        throw new Error('fictional unread ledger')
      })
      expect(() => host.limitsForAPerson()).toThrow('fictional unread ledger')
      await drain()
      expect(latest(a.id)?.providerBlockStatus).toBe('unavailable')
      expect(phase(a.id)?.providerBlockStatus).toBe('unavailable')
    },
  )

  it('goes on saying it for a message that was refused without an end, as that message does', async () => {
    const a = await live()
    const other = await live('auto')
    clock++
    a.handle.holdNextTurn()
    expect(
      (await host.queueMessage(a.id, 'fictional automatic news', THE_APP_ITSELF)).outcome,
    ).toBe('sent')
    const { machine } = a.handle as unknown as {
      machine: { completeTurn(how: 'failed', said: string, limit: object): void }
    }
    machine.completeTurn('failed', 'fictional refusal', {
      provider: 'claude',
      window: 'fictional-usage',
    })
    const refused = {
      ...stoppedAtItsLimit(null),
      queued: [
        {
          holdReasonStatus: 'current',
          holdReason: { is: 'provider-limit', provider: 'claude', resetsAt: null },
        },
      ],
    }
    await eventually(() => latest(a.id)?.queued?.length === 1)
    await drain()
    expect(latest(a.id)).toMatchObject(refused)

    // Whose account the other one uses is not known, so its turn does not send the message.
    clock++
    await host.send(other.id, 'fictional other work', window)
    await eventually(() =>
      window.messages.some((row) => row.sessionId === other.id && row.event.type === 'turn'),
    )
    await drain()
    expect(latest(a.id)).toMatchObject(refused)
    expect(phase(a.id)).toMatchObject(stoppedAtItsLimit(null))
  })

  it('no longer says a conversation stopped at its limit once its account has taken work again', async () => {
    const a = await live()
    const other = await live('auto')
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    await drain()
    expect(phase(a.id)).toMatchObject(stoppedAtItsLimit(null))
    clock++
    await host.send(other.id, 'fictional other work', window)
    await eventually(() =>
      window.messages.some((row) => row.sessionId === other.id && row.event.type === 'turn'),
    )
    await drain()
    const noLimit = { providerBlockStatus: 'current', providerBlock: null }
    expect(latest(a.id)).toMatchObject(noLimit)
    expect(phase(a.id)).toMatchObject(noLimit)
  })

  it.each([
    ['whose account is known', { email: 'fern@example.test' }],
    ['whose account is not known', undefined],
  ])(
    'goes on naming the limit that holds a message for an agent %s, until it goes in',
    async (_which, account) => {
      const lives = await agentsWithAnAccount(false, () => account)
      const a = await live()
      const other = await live('auto')
      if (account !== undefined) await eventually(() => (lives()[a.id]?.identity ?? null) !== null)
      clock++
      a.handle.simulateError(`${UNKNOWN}; resets ${new Date(clock + 60_000).toISOString()}`, false)
      await eventually(() => window.messages.some((row) => row.event.type === 'error'))
      const names = {
        holdReasonStatus: 'current',
        holdReason: { is: 'provider-limit', provider: 'claude', resetsAt: clock + 60_000 },
      }
      expect(
        (await host.queueMessage(a.id, 'fictional automatic news', THE_APP_ITSELF)).outcome,
      ).toBe('queued')
      await drain()
      expect(latest(a.id)?.queued?.[0]).toMatchObject(names)
      expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(names.holdReason.resetsAt))
      expect(phase(a.id)).toMatchObject(stoppedAtItsLimit(names.holdReason.resetsAt))

      clock++
      await host.send(other.id, 'fictional other work', window)
      await eventually(() =>
        window.messages.some((row) => row.sessionId === other.id && row.event.type === 'turn'),
      )
      await drain()
      expect(latest(a.id)?.queued?.[0]).toMatchObject(names)
      expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(names.holdReason.resetsAt))
      expect(phase(a.id)).toMatchObject(stoppedAtItsLimit(names.holdReason.resetsAt))

      // The limits are read again, and that turn counts as work taken: the message waits all the same.
      expect(host['limitHold'].theResetItWaitsFor('claude')).toBeNull()
      await drain()
      expect(latest(a.id)?.queued?.[0]).toMatchObject(names)
      expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(names.holdReason.resetsAt))
      expect(phase(a.id)).toMatchObject(stoppedAtItsLimit(names.holdReason.resetsAt))

      host['limitHold'].lookAtTheLimitAgain('claude')
      await eventually(() => latest(a.id)?.queued?.length === 0)
    },
  )

  it('reports the actual finite policy hold, preserves message IDs, and clears availability without a queue change', async () => {
    const a = await live()
    clock++
    a.handle.simulateError(`${UNKNOWN}; resets ${new Date(clock + 60_000).toISOString()}`, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    const queued = await host.queueMessage(a.id, 'fictional automatic news', THE_APP_ITSELF)
    expect(queued.outcome).toBe('queued')
    await drain()
    const before = latest(a.id)?.queued
    expect(before).toHaveLength(1)
    expect(before?.[0]).toMatchObject({
      holdReasonStatus: 'current',
      holdReason: { is: 'provider-limit', provider: 'claude', resetsAt: clock + 60_000 },
    })
    const id = before?.[0]?.id
    const reads = vi.spyOn(store, 'providerLimitsSeen').mockImplementationOnce(() => {
      throw new Error('fictional unread ledger')
    })
    expect(() => host.limitsForAPerson()).toThrow('fictional unread ledger')
    await drain()
    expect(latest(a.id)).toMatchObject(stoppedAtItsLimit(clock + 60_000))
    expect(latest(a.id)?.queued).toEqual(before)
    expect(reads).toHaveBeenCalledTimes(1)
    reads.mockRestore()
    expect(host.whyWhatIsHeldWaits(a.id)).toContain('limit')
    await drain()
    expect(latest(a.id)?.queued?.[0]).toMatchObject({
      id,
      holdReasonStatus: 'current',
      holdReason: { resetsAt: clock + 60_000 },
    })
    const handed = await host.look(a.id, window, false)
    expect(handed.queued?.[0]).toMatchObject({ id, holdReasonStatus: 'current' })
    expect(handed.liveness.queued?.[0]).toEqual(handed.queued?.[0])
  })

  it('keeps incomplete own-stop coverage unavailable while disclosing the real finite automatic gate', async () => {
    const a = await live()
    clock++
    a.handle.simulateError(`${UNKNOWN}; resets ${new Date(clock + 60_000).toISOString()}`, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    const read = store.providerLimitsSeen.bind(store)
    vi.spyOn(store, 'providerLimitsSeen').mockImplementation((at, changes) => ({
      ...read(at, changes),
      rowsUnread: 1,
    }))
    const polled = host.limitsForAPerson()
    expect(polled.rows.some((row) => row.standing === 'stopped')).toBe(true)
    expect(polled.rowsUnread).toBe(1)
    await drain()
    expect(latest(a.id)?.providerBlockStatus).toBe('unavailable')
    expect(
      (await host.queueMessage(a.id, 'automatic words under the existing gate', THE_APP_ITSELF))
        .outcome,
    ).toBe('queued')
    await drain()
    expect(latest(a.id)?.queued?.[0]).toMatchObject({
      holdReasonStatus: 'current',
      holdReason: { is: 'provider-limit', provider: 'claude', resetsAt: clock + 60_000 },
    })
  })

  it('does not publish a preparation from before the existing sign-in epoch changed', async () => {
    const a = await live()
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    host.limitsForAPerson()
    await drain()
    expect(latest(a.id)?.providerBlock).toEqual({ provider: 'claude', resetsAt: null })
    const read = store.providerLimitsSeen.bind(store)
    const boundary = host as unknown as {
      noteASignInChange(provider: 'claude', lifeSince: number): boolean
    }
    vi.spyOn(store, 'providerLimitsSeen').mockImplementationOnce((at, changes) => {
      const result = read(at, changes)
      clock++
      expect(boundary.noteASignInChange('claude', AT)).toBe(true)
      return result
    })
    expect(host.limitsForAPerson().rows.some((row) => row.standing === 'stopped')).toBe(true)
    await drain()
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
  })

  it('does not warm or renew admission from the window poll', async () => {
    const a = await live()
    const reads = vi.spyOn(store, 'providerLimitsSeen')
    host.limitsForAPerson()
    expect(reads).toHaveBeenCalledTimes(1)
    expect((await host.queueMessage(a.id, 'first automatic news', THE_APP_ITSELF)).outcome).toBe(
      'sent',
    )
    expect(reads).toHaveBeenCalledTimes(2)
  })

  it.each([7, 20])(
    'prepares asynchronously once for %i rows, with zero writer reads on list/state/liveness projections',
    async (count) => {
      await host.closeAll()
      host = anotherHost(true)
      const ids = []
      for (let n = 0; n < count; n++) ids.push((await live()).id)
      const reads = vi.spyOn(store, 'providerLimitsSeen')
      expect(host.resumableSessions()).toHaveLength(count)
      expect(reads).not.toHaveBeenCalled()
      await eventually(() => native?.calls.length === 1)
      expect(host.resumableSessions()).toHaveLength(count)
      host.unresumableSessions()
      await drain()
      expect(native!.calls).toHaveLength(1)
      const canonical = native!.finish().canonical
      expect(canonical).toMatchObject({
        walk: 'every-provider-wall-recently-recorded',
        rowsUnread: 0,
        rows: [],
      })
      await drain()
      const first = host.resumableSessions()
      expect(first.map((row) => row.providerBlockStatus)).toEqual(ids.map(() => 'current'))
      host.unresumableSessions()
      for (const id of ids)
        expect((await host.look(id, window, false)).liveness.providerBlockStatus).toBe('current')
      await drain()
      expect(reads).not.toHaveBeenCalled()
      expect(native!.calls).toHaveLength(1)
    },
  )

  it('marks an expired folded winner unavailable without another query until an existing refresh', async () => {
    const a = await live()
    clock++
    a.handle.simulateError(`${UNKNOWN}; resets ${new Date(clock + 1_000).toISOString()}`, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    host.limitsForAPerson()
    await drain()
    expect(latest(a.id)?.providerBlock?.resetsAt).toBe(clock + 1_000)
    const reads = vi.spyOn(store, 'providerLimitsSeen')
    clock += 1_000
    await vi.advanceTimersByTimeAsync(1_000)
    await drain()
    expect(reads).not.toHaveBeenCalled()
    expect(latest(a.id)?.providerBlockStatus).toBe('unavailable')
    host.limitsForAPerson()
    await drain()
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('does not let an old disclosure callback borrow the next life under the same conversation id', async () => {
    const a = await live()
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    host.limitsForAPerson()
    await drain()
    const boundary = host as unknown as {
      slots: Map<
        string,
        {
          session: {
            currentProviderLimits: () => Pick<
              SessionLivenessMessage['liveness'],
              'providerBlock' | 'providerBlockStatus'
            >
          } | null
        }
      >
    }
    const stale = boundary.slots.get(a.id)?.session?.currentProviderLimits
    if (stale === undefined) throw new Error('live disclosure callback was not registered')
    expect(stale()).toMatchObject({
      providerBlockStatus: 'current',
      providerBlock: { resetsAt: null },
    })
    await host.close(a.id, window)
    await host.resumeSession(a.id, window)
    const next = handles.at(-1)
    if (next === undefined || next === a.handle)
      throw new Error('next provider life was not registered')
    const clears = window.messages.filter((row) => row.event.type === 'provider_limit_clear').length
    next.simulateProviderLimitClear()
    await eventually(
      () =>
        window.messages.filter((row) => row.event.type === 'provider_limit_clear').length > clears,
    )
    await drain()
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
    expect(stale()).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
  })

  it('does not infer an own stopped episode from provider-wide rows after a host restart', async () => {
    const a = await live()
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    host.limitsForAPerson()
    await host.closeAll()
    host = anotherHost(true)
    const reads = vi.spyOn(store, 'providerLimitsSeen')
    const [recorded] = host.resumableSessions()
    expect(recorded).toMatchObject({
      sessionId: a.id,
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    expect(reads).not.toHaveBeenCalled()
    await eventually(() => native?.calls.length === 1)
    const canonical = native!.finish().canonical
    expect(canonical.rows).toHaveLength(1)
    await drain()
    const after = host.resumableSessions()[0]
    expect(after).toMatchObject({
      sessionId: a.id,
      providerBlockStatus: 'current',
      providerBlock: null,
    })
    expect(reads).not.toHaveBeenCalled()
    expect(native!.calls).toHaveLength(1)
  })
  it('keeps a real person command exempt beside automatic mail during an active person turn', async () => {
    const a = await live()
    await host.send(a.id, 'fictional first request', window)
    await eventually(() => window.messages.some((row) => row.event.type === 'permission_request'))
    clock++
    a.handle.simulateError(`${UNKNOWN}; resets ${new Date(clock + 60_000).toISOString()}`, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    expect((await host.queueMessage(a.id, 'automatic follow-up', THE_APP_ITSELF)).outcome).toBe(
      'queued',
    )
    expect((await host.queueMessage(a.id, '/compact', window)).outcome).toBe('queued')
    expect(host.whyWhatIsHeldWaits(a.id)).toContain('limit')
    await drain()
    const queued = latest(a.id)?.queued
    expect(queued).toHaveLength(2)
    expect(queued?.find((row) => row.text.includes('automatic follow-up'))).toMatchObject({
      holdReasonStatus: 'current',
      holdReason: { is: 'provider-limit', resetsAt: clock + 60_000 },
    })
    expect(queued?.find((row) => row.text === '/compact')).toMatchObject({
      holdReasonStatus: 'current',
      holdReason: null,
    })
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
  })

  it('invalidates the own episode on the existing sign-in observation and ignores old-login output', async () => {
    const a = await live()
    clock++
    a.handle.simulateError(UNKNOWN, false)
    await eventually(() => window.messages.some((row) => row.event.type === 'error'))
    host.limitsForAPerson()
    await drain()
    expect(latest(a.id)?.providerBlock?.resetsAt).toBeNull()
    const before = phase(a.id)?.state
    const boundary = host as unknown as {
      noteASignInChange(provider: 'claude', lifeSince: number): boolean
    }
    clock++
    expect(boundary.noteASignInChange('claude', AT)).toBe(true)
    await drain()
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
    expect(phase(a.id)?.state).toEqual(before)
    clock++
    const errors = window.messages.filter((row) => row.event.type === 'error').length
    a.handle.simulateError(UNKNOWN, false)
    await eventually(
      () => window.messages.filter((row) => row.event.type === 'error').length > errors,
    )
    host.limitsForAPerson()
    await drain()
    expect(latest(a.id)).toMatchObject({ providerBlockStatus: 'current', providerBlock: null })
  })
})
