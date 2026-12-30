import {
  fixtureHostPaths,
  settleFixtureTurns,
  fixtureDatabase,
  fixtureProviderConfig,
  RecordingSink,
} from '../lib/host-fixture'
import { type Held, type Gate, type Stops } from './cut-account-cases'
import { pollUntil } from './test-timing'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime, FakeSessionHandle } from '@brobot2/runtime/testing'
import { CodexSessionHandle } from '@brobot2/runtime/codex'
import type { CodexTransport } from '@brobot2/runtime/codex'
import type { ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { readProfileExecution, writeProfileExecution } from '../../src/main/profile-execution-file'
import { RuntimeHost } from './giver-notice-host'
import {
  readKeptAccounts,
  writeKeptAccounts,
  providerAccountsFile,
} from '../../src/main/providers/claude/account-record'
import type { LoginRenewalOperations } from '@brobot2/runtime/provider-module'
import { usageKeptIn } from '../../src/main/provider-usage-file'
import { turnsTheAppCutIn, type CutState } from '../../src/main/turns-the-app-cut-file'
import { theFirstFreeName } from '../lib/the-first-free-name'

/**
 * The one fixture a turn-the-app-cut file stands on: each life of the app is a host over one data
 * folder, with its provider scripted by `Stops`. The files that split `a-turn-the-app-cut-is-continued-once`
 * by behaviour each call `installCutFixture()` in their describe and read these bindings.
 * ⚠️ The bindings are live, so a test reads `now` and `clock` as it always did; it sets the clock
 * with `setClock`, because an imported binding cannot be assigned.
 */

const local = (hour: number, minute: number, second = 0): number =>
  new Date(2026, 9, 10, hour, minute, second).getTime()
export const CUT = local(2, 53)
export const SOON = CUT + 5 * 60_000
export const TOO_LATE = CUT + 61 * 60_000

export const GAP = 60
export const ACCOUNT_WAIT = 300
export const PROGRAM_WAIT = 900
export const LIMIT_GAP = 700
export const LIMIT_LOOK = 50
const NOTICE = 'a-turn-the-app-cut'

export const waitFor = (predicate: () => boolean, what: string) =>
  pollUntil(predicate, what, { attempts: 1000, intervalMs: 10 })

export const settle = (): Promise<void> => settleFixtureTurns(4, GAP + 30)

export function held(why: string): Held {
  let end = (): void => {}
  const promise = new Promise<void>((_resolve, reject) => {
    end = () => reject(new Error(why))
  })
  promise.catch(() => {})
  return { promise, end }
}

export function aGate(): Gate {
  let open = (): void => {}
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

interface Life {
  readonly db: AppDatabase
  readonly store: SessionStore
  readonly host: RuntimeHost
  readonly stops: Stops
  readonly asked: string[]
  readonly startedAt: number[]
}

const EMAIL = { ada: 'ada@example.test', bea: 'bea@example.test' } as const

let userData: string
export let root: string
let lives: Life[]
export let now: Life
export let handles: FakeSessionHandle[]
let issued: FakeProviderSessions
let counter: number
export let clock: number
export let window: RecordingSink

/** The tests set the clock through this: an imported binding cannot be assigned. */
export const setClock = (value: number): void => {
  clock = value
}

export const tick = (): number => clock++

const fitted = (handle: FakeSessionHandle, stops: Stops, home: string): FakeSessionHandle => {
  const account = stops.account ?? 'ada'
  const fake = handle as unknown as {
    account?: () => unknown
    machine: { beginTurn(): number | null; refusedTurn(): Error }
  }
  const answersFrom = performance.now() + (stops.accountAfterMs ?? 0)
  fake.account = () => {
    if (account === 'broken') throw new Error('the account could not be read')
    return account === 'never' || performance.now() < answersFrom
      ? undefined
      : account === 'none'
        ? null
        : {
            email: EMAIL[account],
            ...(stops.organization === undefined ? {} : { organization: stops.organization }),
          }
  }
  const { signIn } = stops
  if (signIn !== undefined) {
    const startedOn = signIn.login
    const moved = async (): Promise<boolean> => signIn.login !== startedOn
    Object.assign(handle, { checkSignIn: moved, signInRenewedHere: moved })
  }
  const gate = stops.signInGate
  if (gate !== undefined) {
    ;(handle as unknown as { checkSignIn: () => Promise<boolean> }).checkSignIn = async () => {
      await gate.promise
      return false
    }
  }
  if (stops.tag !== undefined) {
    const tag = stops.tag
    ;(handle as unknown as { signInTag: () => string }).signInTag = () => tag
  }
  if (stops.savedKeyRevision !== undefined) {
    writeFileSync(
      join(home, 'brobot-api-key-login.json'),
      JSON.stringify({ setAt: stops.savedKeyRevision }),
    )
    const keyHandle = new CodexSessionHandle({} as CodexTransport, root, 0, home)
    keyHandle.noteLaunchLogin({ account: 'api-key', signIn: null })
    Object.defineProperty(handle, 'signInTag', { value: () => keyHandle.signInTag() })
  }
  if (stops.turnsStayOpen === true) {
    handle.send = async (): Promise<void> => {
      if (fake.machine.beginTurn() === null) throw fake.machine.refusedTurn()
    }
  }
  const closing = stops.closeWaitsFor
  if (closing !== undefined) {
    const close = handle.close.bind(handle)
    handle.close = async (): Promise<void> => {
      await closing.promise
      await close()
    }
  }
  const wait = stops.beforeTheWordsAreTaken
  if (wait !== undefined) {
    handle.send = async (): Promise<void> => {
      await wait.promise
    }
  }
  return handle
}

const renewalOf = (signIn: NonNullable<Stops['signIn']>): LoginRenewalOperations => ({
  launchLabel: 'a fictional renewal',
  renew: async () => 'not-needed',
  renewRejected: async () => {
    const refused = signIn.login
    await signIn.renews()
    return signIn.login === refused ? 'not-renewed' : 'renewed'
  },
  prepare: async (prepare) => ({ home: await prepare(), loginRenewed: false }),
})

class ProviderOfALife extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly stops: Stops,
    private readonly asked: string[],
    private readonly startedAt: number[],
  ) {
    super(provider, { sessions: issued })
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    const handle = fitted(await super.start(options), this.stops, options.providerHome)
    this.asked.push(handle.ref.sessionId)
    this.startedAt.push(performance.now())
    handles.push(handle)
    return handle
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    this.asked.push(ref.sessionId)
    this.startedAt.push(performance.now())
    const failing = this.stops.startsFailFor
    if (failing !== undefined && options.providerHome.includes(`${sep}${failing}${sep}`)) {
      throw new Error('the provider could not start')
    }
    if (this.stops.beforeTheProviderIsUp !== undefined) {
      await this.stops.beforeTheProviderIsUp.promise
    }
    const handle = fitted(await super.resume(ref, options), this.stops, options.providerHome)
    handles.push(handle)
    return handle
  }
}

export const starts = (
  moment: number,
  stops: Stops = {},
  deferred = false,
  listed = deferred,
): Life => {
  clock = moment
  const folder = userData
  const db = fixtureDatabase(folder)
  const store = createSessionStore(db, tick, undefined, theFirstFreeName)
  const asked: string[] = []
  const startedAt: number[] = []
  const life: Life = {
    db,
    store,
    stops,
    asked,
    startedAt,
    host: new RuntimeHost({
      store,
      deferStartupUntilFirstList: deferred,
      ...fixtureHostPaths(() => folder),
      createRuntime: (provider: Provider) => new ProviderOfALife(provider, stops, asked, startedAt),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      interruptWaitMs: 40,
      readProviderConfig: fixtureProviderConfig,
      ...(stops.nobodyListens === true ? {} : { statesMoved: () => {} }),
      ...(stops.services === true
        ? {
            profileExecution: {
              read: () => readProfileExecution(db),
              write: (kept) => writeProfileExecution(db, kept),
              owned: true,
            },
          }
        : {}),
      turnsTheAppCut: {
        read: () => turnsTheAppCutIn(db).read(),
        write: (kept) => {
          if (stops.cutsCannotBeKept === true) throw new Error('the disk is full')
          turnsTheAppCutIn(db).write(kept)
        },
      },
      usageKept: usageKeptIn(db),
      accountsKept: {
        read: () => readKeptAccounts(providerAccountsFile(folder)),
        write: (kept) => {
          if (stops.accountsCannotBeKept)
            throw new Error(`EACCES: cannot write '${providerAccountsFile(folder)}'`)
          writeKeptAccounts(providerAccountsFile(folder), kept)
        },
      },
      ...(stops.signIn === undefined ? {} : { loginRenewal: () => renewalOf(stops.signIn!) }),
      accountWaitMs: ACCOUNT_WAIT,
      startGapMs: GAP,
      aProgramStartsAgainAfterMs: stops.programWaitMs ?? PROGRAM_WAIT,
      limitWakesApartMs: LIMIT_GAP,
      ...(stops.limitLookMs === undefined
        ? {}
        : { lookAtTheLimitAgainMs: stops.limitLookMs, afterALimitResetsMs: 0 }),
      idleStopAfterMs: 7_654_321,
    }),
  }
  lives.push(life)
  if (listed) void life.host.listConversations()
  now = life
  return life
}

/** Each file registers the same hooks, so every test starts from a fresh data folder and life. */
export function installCutFixture(): void {
  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-cut-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-cut-root-'))
    lives = []
    handles = []
    issued = new FakeProviderSessions()
    counter = 0
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    for (const life of lives) {
      life.stops.beforeTheProviderIsUp?.end()
      life.stops.beforeTheWordsAreTaken?.end()
    }
    await settle()
    for (const life of lives) await life.host.closeAll()
    vi.restoreAllMocks()
    for (const life of lives) life.db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })
}

export const ledger = (id: string): TranscriptEvent[] =>
  now.store.events(id).map((entry) => entry.event)
export const continuations = (id: string): string[] =>
  ledger(id)
    .filter(
      (event) =>
        event.type === 'user_turn' && (event as { appNotice?: string }).appNotice === NOTICE,
    )
    .map((event) => (event as { text: string }).text)
export const heldCount = (id: string): number =>
  ledger(id).filter(
    (event) =>
      event.type === 'message_queued' && (event as { appNotice?: string }).appNotice === NOTICE,
  ).length
export const stateOf = (id: string): CutState | undefined =>
  turnsTheAppCutIn(now.db).read().cuts[id]?.state
export const providerIdOf = (id: string): string => {
  const found = now.store.find(id)
  if (found === null) throw new Error(`${id} has no provider ref`)
  return found.ref.sessionId
}
export const askedFor = (life: Life, id: string): number =>
  life.asked.filter((one) => one === providerIdOf(id)).length
export const running = (life: Life, id: string): boolean =>
  (life.host as unknown as { slots: Map<string, { session: unknown }> }).slots.get(id)?.session !=
  null

/** Claude's usage limit is reached, as another conversation's provider said it, until an hour on. */
export const theLimitIsReached = (): void => {
  const resets = new Date(clock + 60 * 60_000).toISOString()
  now.store.create({
    id: 'sess_wall',
    provider: 'claude',
    cwd: root,
    approvalMode: 'ask',
    profileId: 'default',
  })
  now.store.append(
    'sess_wall',
    0,
    {
      type: 'error',
      message: `claude is rate-limited (five_hour) — the turn may stall until it resets; resets ${resets}`,
      fatal: false,
    } as TranscriptEvent,
    clock,
  )
  // Past the while the host reads the limits once for.
  clock += 6_000
}

/** The ordinal of the conversation's newest `launched` row. */
export const itsNewestLaunch = (id: string): number | undefined =>
  now.store
    .events(id)
    .filter((entry) => entry.event.type === 'launched')
    .map((entry) => (entry as unknown as { ordinal: number }).ordinal)
    .at(-1)

/** The conversation's latest provider handle. */
export const itsHandle = (id: string): FakeSessionHandle => {
  const ref = providerIdOf(id)
  const found = handles.filter((one) => one.ref.sessionId === ref).at(-1)
  if (found === undefined) throw new Error(`${id} has no provider handle`)
  return found
}
/** Its provider's program stops while its turn runs, as a process that exits ends a session. */
export const itsProgramStops = (id: string): void => {
  itsHandle(id).simulateError('the provider process exited', true)
}
/** Its running turn ends on Claude's usage limit, which resets this long from now. */
export const itsTurnMeetsTheLimit = (
  id: string,
  resetsInMs: number | null,
  more: { readonly creditsRequired?: true } = {},
): number => {
  const resetsAt = clock + (resetsInMs ?? 0)
  const fake = itsHandle(id) as unknown as {
    push(event: unknown): void
    machine: { completeTurn(outcome: string, message?: string, limit?: unknown): void }
  }
  // ⚑ As Claude's adapter says it first: the limit's own line, which the hold reads.
  const resets = resetsInMs === null ? '' : `; resets ${new Date(resetsAt).toISOString()}`
  fake.push({
    type: 'error',
    message: `claude is rate-limited (five_hour) — the turn may stall until it resets${resets}`,
    fatal: false,
  })
  fake.machine.completeTurn('failed', 'You have reached your usage limit.', {
    provider: 'claude',
    window: 'five_hour',
    ...(resetsInMs === null ? {} : { resetsAt }),
    ...more,
  })
  return resetsAt
}
/** Its provider refuses the login it runs on, in the middle of a turn, and its program ends. */
export const itsSignInIsRefused = (id: string): void => {
  const fake = itsHandle(id) as unknown as {
    push(event: unknown): void
    machine: { fatalAfterReportedError(said: { loginRefused: boolean }): void }
    queue: { close(): void }
  }
  fake.push({ type: 'error', message: 'token expired', fatal: true, cause: 'auth_stale' })
  fake.machine.fatalAfterReportedError({ loginRefused: true })
  fake.queue.close()
}

export const opensOne = async (stops: Stops = {}): Promise<string> => {
  const { sessionId } = await now.host.createSession(
    {
      provider: stops.provider ?? 'claude',
      profileId: 'agent-a',
      approvalMode: 'auto',
      cwd: root,
    },
    window,
  )
  return sessionId
}

/** A conversation whose turn is running when the life ends. */
export const aTurnRunsIn = async (stops: Stops = {}): Promise<string> => {
  starts(CUT - 60_000, { turnsStayOpen: true, ...stops })
  const sessionId = await opensOne(stops)
  await settle()
  clock = CUT - 10_000
  await now.host.send(sessionId, 'build the thing', window)
  await settle()
  clock = CUT
  return sessionId
}

export const accountCases = {
  life: () => now,
  folder: () => userData,
  root: () => root,
  handles: () => handles,
  window: () => window,
  aTurnRunsIn,
  starts,
  stateOf,
  continuations,
  ledger,
  askedFor,
  waitFor,
  settle,
  EMAIL,
  CUT,
  SOON,
}
