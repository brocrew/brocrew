import { snapshotWindowReads } from '../helpers/snapshot-window-reads'
import { waitFor } from './f093-host'
import { callOn } from '../helpers/call-tool'
import {
  RecordingSink,
  closeHostFixtureFailFast,
  fixtureLedger,
  neutralHostDeps,
} from './host-fixture'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect } from 'vitest'
import { ResumeError } from '@brobot2/runtime'
import { FakeLaunchGate, FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentToolset, ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from '../../src/main/runtime/runtime-host'
import { type ToolName } from '../../src/main/runtime/agent-tools'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import type { RuntimeChangeMessage } from '../../src/shared/runtime-ipc'
import { undrivenSentence } from '../../src/shared/stalled-work'

/**
 * ⚑ **What a giver is told about work a quit caught MID-TURN** (D-016c) — the turn the quit
 * interrupted, rendered, so a sentence that moves moves here with it. ⛔ Never a stop's own words:
 * a stop is no cause, and nothing says a conversation is open or has ended.
 */
export const ITS_TURN_WAS_STOPPED = undrivenSentence('turn_interrupted')

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../../src/main/db/migrations')

export type Notice = TranscriptEvent & {
  readonly text: string
  readonly messageId?: string
  readonly work?: { readonly piece?: string }
}

/** ⛔ Every provider launch the host asks for, in order — `start` or `resume`, and for which ref. */
interface Launched {
  readonly kind: 'start' | 'resume'
  readonly handle: FakeSessionHandle
}

export class CountingRuntime extends FakeRuntime {
  /** ⚑ See {@link CountingRuntime.resume} — `null` except inside the one test that sets it. */
  static failTheNextResume: Error | null = null
  /**
   * ⚑ **706 · an error a REAL adapter made, thrown as it is** — see {@link CountingRuntime.resume}.
   * `null` except inside the test that sets it.
   */
  static theNextResumeThrows: unknown = null

  constructor(
    provider: Provider,
    private readonly launched: Launched[],
    private readonly handed: AgentToolset[],
    sessions: FakeProviderSessions,
    gate: FakeLaunchGate | undefined,
  ) {
    super(provider, { sessions, ...(gate === undefined ? {} : { gate }) })
  }
  override async start(options: StartOptions): ReturnType<FakeRuntime['start']> {
    const handle = await super.start(options)
    this.launched.push({ kind: 'start', handle })
    if (options.agentTools) this.handed.push(options.agentTools)
    return handle
  }
  override async resume(
    ref: SessionRef,
    options: ResumeOptions,
  ): ReturnType<FakeRuntime['resume']> {
    // ⚑ **A setup failure, as a real adapter reports one** — a `ResumeError` WITH its cause (an
    // app-server that died in the handshake). One shot, set by the test that needs it.
    const failure = CountingRuntime.failTheNextResume
    if (failure !== null) {
      CountingRuntime.failTheNextResume = null
      throw new ResumeError(ref, `resume failed: ${failure.message}`, { cause: failure })
    }
    // ⚑ **706 · …or the error a real adapter raised, verbatim** — so what the host reads is the
    // adapter's own object, not a stand-in shaped like it. One shot.
    const thrown = CountingRuntime.theNextResumeThrows
    if (thrown !== null) {
      CountingRuntime.theNextResumeThrows = null
      throw thrown
    }
    const handle = await super.resume(ref, options)
    this.launched.push({ kind: 'resume', handle })
    if (options.agentTools) this.handed.push(options.agentTools)
    return handle
  }
}

export function restartWorld() {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let hosts: RuntimeHost[]
  let launched: Launched[]
  let handed: AgentToolset[]
  let issued: FakeProviderSessions
  let counter: number
  let clock: number
  let window: RecordingSink
  /** ⚑ Set by a test that needs to be INSIDE a launch when the quit lands; unset otherwise. */
  let gate: FakeLaunchGate | undefined
  /** ⚑ **699** · every change the host announced to the windows — what makes a Work tab re-read. */
  let announced: RuntimeChangeMessage[]
  const tick = (): number => clock++

  const buildHost = (Host = RuntimeHost): RuntimeHost => {
    const built = new Host({
      store,
      ...snapshotWindowReads(join(userData, 'brobot2.sqlite'), db),
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new CountingRuntime(provider, launched, handed, issued, gate),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = join(userData, 'provider-homes', profileId ?? 'default', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      announce: (change) => {
        announced.push(change)
      },
      readProviderConfig: (_provider, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
    })
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-692-'))
    // ⚑ Real path: macOS hands out `/var/…`, which is `/private/var/…`, and a handed attachment is
    // refused when the path it names and the path it resolves to differ.
    root = realpathSync(mkdtempSync(join(tmpdir(), 'brobot2-692-root-')))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 7_000_000
    store = createSessionStore(db, tick)
    counter = 0
    hosts = []
    launched = []
    handed = []
    issued = new FakeProviderSessions()
    gate = undefined
    announced = []
    CountingRuntime.failTheNextResume = null
    CountingRuntime.theNextResumeThrows = null
    host = buildHost()
    window = new RecordingSink('webContents:1')
  })

  afterEach(() => closeHostFixtureFailFast(hosts, db, userData, root))

  const { ledger } = fixtureLedger(() => store)

  /**
   * ⚑ **Let every timer the launch armed fire** before counting what it started — a start deferred
   * one tick would otherwise pass a count taken in the same synchronous run (found by review).
   */
  const letItSettle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

  /** ⚑ The graceful quit a person's ⌘Q is, then the next launch — its own store object. */
  const quitAndRelaunch = async (): Promise<void> => {
    await host.closeAll()
    store = createSessionStore(db, tick)
    host = buildHost()
  }

  /** ⛔ A crash or a kill: the next launch happens and the quit never ran. */
  const crashAndRelaunch = (Host = RuntimeHost): void => {
    store = createSessionStore(db, tick)
    host = buildHost(Host)
  }

  /** ⚑ The TEXT a model reads, beside the payload `callOn` returns. */
  const textOf = async (
    toolset: AgentToolset,
    name: ToolName,
    args: Record<string, unknown>,
  ): Promise<{ structured: Record<string, unknown>; text: string }> => {
    const tool = toolset.tools.find((one) => one.name === name)
    if (tool === undefined) throw new Error(`no such tool: ${name}`)
    const said = await tool.call(args)
    return { structured: said.structured as Record<string, unknown>, text: said.text }
  }

  const lastToolset = (): AgentToolset => {
    const last = handed.at(-1)
    if (last === undefined) throw new Error('no toolset was handed out')
    return last
  }

  /**
   * What the rail says about one conversation — the row the renderer folds. ⚑ **D-017b** — its
   * `running`, and no word for how it stopped: the row carries no kept-open fact and no crash reason
   * (asserted on every read, so a split that came back would redden every arm here).
   */
  const listed = (sessionId: string): { running: string } | undefined => {
    const row = host.resumableSessions().find((one) => one.sessionId === sessionId)
    if (row === undefined) return undefined
    expect(row, sessionId).not.toHaveProperty('keptOpenAcrossAQuit')
    expect(row, sessionId).not.toHaveProperty('closedBecauseTheAppDidNotFinishQuitting')
    return { running: row.running }
  }

  /** An identity exists only once a person has run a conversation as it (341 criterion 12). */
  const bringIntoBeing = async (profileId: string): Promise<void> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode: 'ask', cwd: root },
      window,
    )
    await host.close(sessionId, window)
  }

  /** ⚑ **D-016 · the agent each of the lead's children is** — a give names a profile, not an id. */
  const profileOfChild = new Map<string, string>()
  const profileOf = (child: string): string => {
    const profile = profileOfChild.get(child)
    if (profile === undefined) throw new Error(`${child} is none of the lead's children`)
    return profile
  }

  /** ⚑ **One conversation in the one state** — the rail row's own `state`. */
  const isIdle = (sessionId: string): boolean =>
    host.resumableSessions().find((one) => one.sessionId === sessionId)?.state.is === 'idle'

  /**
   * ⚑ **The incident's shape**: a person's lead in a window, and three agents it gave work to and
   * that handed it back — four open, idle conversations at the moment of the quit.
   *
   * ⚑ **D-016 · a give starts each child, and its brief is the child's first turn**, so the three
   * are made in `auto` — each brief runs and ends — and each hands its piece back with
   * `reply_to_parent`, so none holds open work and each is idle, as a spawned child was. ⚑ **699's
   * one variation**: `approvalMode` is then the lead's and its children's, set on all four
   * (`a-mode-a-child-inherits` is why they share it). ⚠️ `auto` is how a child's turn ENDS in the
   * double — in `ask` it parks on a permission card.
   */
  const theFourOpen = async (
    approvalMode: 'ask' | 'auto' = 'ask',
  ): Promise<{
    lead: string
    children: [string, string, string]
    leadTools: AgentToolset
  }> => {
    const kids = ['mock-dev', 'mock-dev-2', 'platform-runtime-pm']
    for (const kid of kids) await bringIntoBeing(kid)
    const { sessionId: lead } = await host.createSession(
      { provider: 'claude', profileId: 'lead', approvalMode: 'auto', cwd: root },
      window,
    )
    const leadTools = lastToolset()
    // ⚑ **D-016** — the lead holds the ruled `any`: the `same-project` narrowing it took went with
    // projects, and `none` would refuse every message to its own children.
    const children: string[] = []
    for (const kid of kids) {
      const given = await callOn(leadTools, 'give_work', {
        to: 'new',
        conversation_title: `the ${kid} half of the work`,
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: kid,
        title: `the ${kid} half of the work`,
        brief: `the ${kid} half of the work`,
      })
      expect(given.outcome, JSON.stringify(given)).toBe('ok')
      const child = given.agent as string
      const childTools = lastToolset()
      await waitFor(
        () => ledger(child).some((event) => event.type === 'turn'),
        'the brief’s turn to end',
      )
      const replied = await callOn(childTools, 'reply_to_parent', {
        piece: given.piece,
        outcome: 'done',
        summary: 'done',
      })
      expect(replied.outcome, JSON.stringify(replied)).toBe('ok')
      profileOfChild.set(child, kid)
      children.push(child)
    }
    const [a, b, c] = children
    if (a === undefined || b === undefined || c === undefined) throw new Error('three gives')
    await waitFor(() => [lead, ...children].every(isIdle), 'the four to be idle, every reply read')
    if (approvalMode === 'ask') {
      for (const id of [lead, ...children]) await host.setApprovalMode(id, 'ask', THE_APP_ITSELF)
    }
    return { lead, children: [a, b, c], leadTools }
  }

  /**
   * ⚑ **D-016 · work for one of the lead's children is a give to its agent**, which reaches that
   * very child — the lead's one conversation with it. ⚑ Returns the piece it opened.
   */
  const giveTo = async (tools: AgentToolset, child: string, text: string): Promise<string> => {
    const given = await callOn(tools, 'give_work', {
      to: child,
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: profileOf(child),
      title: text,
      brief: text,
    })
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    expect(given.agent).toBe(child)
    return given.piece as string
  }

  const sendUsageWithNotes = (child: string) => {
    const notes = join(root, 'notes.md')
    writeFileSync(notes, 'the notes\n')
    return host.startAndSend(child, '/usage', window, [
      { path: notes, kind: 'file', outsideCwd: false },
    ])
  }

  /** A person presses a row the rail drew — the one gesture a person's row offers. */
  const personPresses = async (sessionId: string): Promise<AgentToolset> => {
    await host.resumeSession(sessionId, window)
    return lastToolset()
  }

  /**
   * ⚑ **The provider's answer to one message.** The double echoes the whole turn it was handed,
   * and the app wraps a turn — who sent it before, any handed paths after — so the words are INSIDE
   * the echo.
   */
  const answered = (sessionId: string, text: string): boolean =>
    ledger(sessionId).some(
      (event) =>
        event.type === 'assistant_message' &&
        event.text.startsWith('echo: ') &&
        event.text.includes(text),
    )

  /** ⚑ Every notice a conversation was handed or holds about ONE piece, in ledger order. */
  const noticesAbout = (sessionId: string, taskId: string): Notice[] =>
    ledger(sessionId).filter(
      (event) =>
        (event.type === 'user_turn' || event.type === 'message_queued') &&
        (event as Notice).work?.piece === taskId,
    ) as Notice[]

  const saying = (notices: readonly Notice[], words: string): Notice[] =>
    notices.filter((one) => one.text.includes(words))

  /** ⚑ What the person's band says about one task — `stalledWorkForAPerson`, the complement. */
  const inThePersonsBand = (taskId: string): number =>
    host.stalledWorkForAPerson().rows.filter((row) => row.piece === taskId).length

  const expectOnlyTheReadNotice = async (lead: string, taskId: string): Promise<void> => {
    await personPresses(lead)
    await letItSettle()
    expect(saying(noticesAbout(lead, taskId), ITS_TURN_WAS_STOPPED)).toHaveLength(1)
    expect(noticesAbout(lead, taskId)).toHaveLength(1)
    expect(inThePersonsBand(taskId)).toBe(0)
  }

  return {
    get launched() {
      return launched
    },
    get host() {
      return host
    },
    get window() {
      return window
    },
    get gate() {
      return gate
    },
    get store() {
      return store
    },
    get root() {
      return root
    },
    get announced() {
      return announced
    },
    get db() {
      return db
    },
    get issued() {
      return issued
    },
    get userData() {
      return userData
    },
    set host(value: typeof host) {
      host = value
    },
    set gate(value: typeof gate) {
      gate = value
    },
    theFourOpen,
    sendUsageWithNotes,
    noticesAbout,
    saying,
    inThePersonsBand,
    expectOnlyTheReadNotice,
    listed,
    quitAndRelaunch,
    letItSettle,
    personPresses,
    answered,
    textOf,
    giveTo,
    ledger,
    crashAndRelaunch,
    lastToolset,
    buildHost,
    tick,
  }
}

export type RestartWorld = ReturnType<typeof restartWorld>
