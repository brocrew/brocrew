import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach } from 'vitest'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { AgentToolset, SessionHandle } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { resourcesRoot } from '../../src/main/resources/resources'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { RuntimeHost, type TestHostDeps as RuntimeHostDeps } from '../helpers/test-host'
import { agentToolsFor, type ToolName } from '../../src/main/runtime/agent-tools'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import {
  fixtureProviderConfig,
  migrationsFolder,
  neutralHostDeps,
  RecordingSink,
  syntheticProviderHome,
} from './host-fixture'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { answerOn, textOf } from '../helpers/call-tool'
import { HandleKeepingRuntime } from '../helpers/handle-keeping-runtime'
import { waitFor } from './f093-host'
import { newConversationGive } from './give-fixture'
import type { ToolWatchingRuntime } from './provider-double'
import type { FakeRuntime, FakeSessionHandle } from '@brobot2/runtime/testing'

/** What a test reads off its world; every field is filled again before each test. */
export interface ToolWatchingWorld {
  userData: string
  root: string
  db: AppDatabase
  store: SessionStore
  host: RuntimeHost
  hosts: RuntimeHost[]
  window: RecordingSink
  handed: AgentToolset[]
  issued: FakeProviderSessions
  /** What a provider double keeps, what a test claims, and a counter the test owns. */
  handles: FakeSessionHandle[]
  claimed: Set<string>
  pairs: number
  /** The ledger clock: `tick` hands out the next moment, and a test may move it. */
  clock: number
  tick: () => number
  /** Builds another host over a store (the world's own by default); it is closed with the world. */
  buildHost: (over?: SessionStore, extra?: Partial<RuntimeHostDeps>) => RuntimeHost
  nextSessionId: () => string
  /** Opens a conversation from the person's window, in the world's folder. */
  personOpens: (
    profileId: string,
    on?: RuntimeHost,
    provider?: Provider,
    approvalMode?: 'ask' | 'auto',
  ) => Promise<string>
  /** Opens a conversation for a profile and closes it again, so the profile's identity exists. */
  bringIdentityIntoBeing: (profileId: string, provider?: Provider) => Promise<void>
  theToolsetJustHandedOut: () => AgentToolset
  /** The next numbered pair: the worker's profile and a sibling exist, and the PM is open with its tools. */
  aPmAndItsWorkerProfile: (
    provider?: Provider,
    approvalMode?: 'ask' | 'auto',
    firstWorkerSuffix?: '-a',
  ) => Promise<{ pm: string; pmProfile: string; workerProfile: string; pmTools: AgentToolset }>
  /** What a conversation's ledger holds, as events. */
  ledger: (sessionId: string) => TranscriptEvent[]
  /** Ledger rows of one event type, with their original ordinals. */
  rowsOf: <Type extends TranscriptEvent['type']>(
    sessionId: string,
    type: Type,
  ) => { ordinal: number; event: Extract<TranscriptEvent, { type: Type }> }[]
  /** Answers a parked conversation’s cards until the requested condition holds. */
  unblockUntil: (sessionId: string, until: () => boolean, what: string) => Promise<void>
  /** The provider handle the double issued last. */
  latestHandle: () => FakeSessionHandle
  /** Starts a conversation through a PM’s real give tool. */
  anAgentRunning: (profileId: string, title: string) => Promise<string>
  toolsOf: (sessionId: string) => {
    set: AgentToolset
    call: (name: ToolName, args?: Record<string, unknown>) => Promise<Record<string, unknown>>
    say: (name: ToolName, args?: Record<string, unknown>) => Promise<string>
  }
  /** The caller a PM's own tools present: `agentCallerId`, spelled once. */
  asPm: (pm: string) => { ownerId: string }
  /** Answers the permission card a conversation's turn is parked on, from `surface`. */
  clearTheCard: (sessionId: string, surface: RecordingSink) => Promise<void>
  /** Waits for the card a turn parks on and returns its id. */
  cardOn: (sessionId: string) => Promise<string>
  /** Answers the card a turn parks on, as the claiming window, and waits for the turn's terminal. */
  letTheTurnFinish: (sessionId: string) => Promise<void>
  /** Sends a long piece of work and waits until its turn parks on its permission card. */
  makeItWork: (handle: FakeSessionHandle) => Promise<void>
  busy: (sessionId: string, handle: FakeSessionHandle, by?: { ownerId: string }) => Promise<void>
}

/**
 * A host over a scratch folder and a real database, whose provider hands every toolset it starts
 * with to the test, a person's window beside it, and a folder to open conversations in. Call it
 * inside `describe`: it registers the hooks that build the world before each test and close it
 * after, and returns the world the tests read.
 */
export function aToolWatchingWorld(options: {
  /** What the two scratch folders are named after. */
  prefix: string
  /** Where the ledger clock starts in each test; without it, the store and host keep the real clock. */
  clockStart?: number
  /** The provider double a launch uses: the toolset-watching one, or the one that also resumes. */
  runtime?: new (
    provider: Provider,
    handed: AgentToolset[],
    sessions: FakeProviderSessions,
    decorateStart?: (handle: SessionHandle) => SessionHandle,
  ) => ToolWatchingRuntime
  /** What a launch's handle is given before the host gets it, with the `runtime` above. */
  decorateStart?: (handle: SessionHandle) => SessionHandle
  /** Or any other provider double, made from the world's handles and sessions. */
  makeRuntime?: (
    provider: Provider,
    parts: { handles: FakeSessionHandle[]; issued: FakeProviderSessions },
  ) => FakeRuntime
  /** Whether `world.claimed` collects every conversation a person opens. */
  claimOpened?: boolean
  /** Whether the host gets a resources folder under the world's folder. */
  resources?: boolean
  /** The host class under test: the product's, unless a test stands one in front of it. */
  hostClass?: typeof RuntimeHost
  /** How a person opens a conversation here; asking by default. */
  approvalMode?: 'ask' | 'auto'
  /** Whether a person is behind the test window, true by default. */
  aPersonIsBehindIt?: boolean
  /** Releases any work parked by the test before its hosts close. */
  beforeClose?: () => void
  /** Host dependencies this test sets beside the usual ones. */
  extraDeps?: (world: { userData: string; db: AppDatabase }) => Partial<RuntimeHostDeps>
}): ToolWatchingWorld {
  const world = {} as ToolWatchingWorld
  world.tick = () => world.clock++
  world.personOpens = async (
    profileId,
    on = world.host,
    provider = 'claude',
    approvalMode = options.approvalMode ?? 'ask',
  ) => {
    const { sessionId } = await on.createSession(
      { provider, profileId, approvalMode, cwd: world.root },
      world.window,
    )
    if (options.claimOpened) world.claimed.add(sessionId)
    return sessionId
  }
  world.bringIdentityIntoBeing = async (profileId, provider) => {
    const id = await world.personOpens(profileId, world.host, provider)
    await world.host.close(id, world.window)
  }
  world.aPmAndItsWorkerProfile = async (provider, approvalMode, firstWorkerSuffix) => {
    const nth = ++world.pairs
    const pmProfile = `pm-${String(nth)}`
    const worker = `worker-${String(nth)}`
    const workerProfile = worker + (firstWorkerSuffix ?? '')
    for (const one of [workerProfile, `${worker}-b`])
      await world.bringIdentityIntoBeing(one, provider)
    const pm = await world.personOpens(pmProfile, world.host, provider, approvalMode)
    return { pm, pmProfile, workerProfile, pmTools: agentToolsFor(world.host, pm) }
  }
  world.theToolsetJustHandedOut = () => {
    const last = world.handed.at(-1)
    if (last === undefined) throw new Error('no toolset was handed to that launch')
    return last
  }
  let counter = 0
  world.nextSessionId = () => `sess_${++counter}`
  world.buildHost = (over = world.store, extra) => {
    const built = new (options.hostClass ?? RuntimeHost)({
      store: over,
      ...neutralHostDeps(() => world.userData),
      createRuntime: (provider: Provider) =>
        options.makeRuntime?.(provider, world) ??
        new options.runtime!(provider, world.handed, world.issued, options.decorateStart),
      prepareProviderHome: syntheticProviderHome(() => world.userData),
      providerHomePath: (provider: Provider) => join(world.userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(world.userData, sessionId, requested),
      newSessionId: world.nextSessionId,
      ...(options.clockStart === undefined ? {} : { now: world.tick }),
      readProviderConfig: fixtureProviderConfig,
      ...(options.resources ? { resourcesRoot: () => resourcesRoot(world.userData) } : {}),
      ...options.extraDeps?.({ userData: world.userData, db: world.db }),
      ...extra,
    })
    world.hosts.push(built)
    return built
  }
  world.ledger = (sessionId) => world.store.events(sessionId).map((entry) => entry.event)
  world.latestHandle = () => {
    const handle = world.handles.at(-1)
    if (handle === undefined) throw new Error('no provider handle has been issued')
    return handle
  }
  world.asPm = (pm) => ({ ownerId: `agent:${pm}` })
  world.makeItWork = async (handle) => {
    handle.simulateThinking({ text: 'driving the browser', redacted: false })
    await waitFor(() => handle.status() === 'working', 'the conversation to be working')
  }
  world.clearTheCard = async (sessionId, surface) => {
    const card = world
      .ledger(sessionId)
      .filter(
        (event): event is TranscriptEvent & { type: 'permission_request'; id: string } =>
          event.type === 'permission_request',
      )
      .at(-1)
    if (card === undefined) throw new Error(`${sessionId} is not parked on anything`)
    await world.host.respondPermission(sessionId, card.id, { outcome: 'allow' }, surface)
  }
  world.cardOn = async (sessionId) => {
    await waitFor(
      () => world.ledger(sessionId).some((event) => event.type === 'permission_request'),
      'the card the turn parks on',
    )
    const asked = world
      .ledger(sessionId)
      .filter((event) => event.type === 'permission_request')
      .at(-1)
    if (asked === undefined || asked.type !== 'permission_request') {
      throw new Error('no permission request on the ledger')
    }
    return asked.id
  }
  world.letTheTurnFinish = async (sessionId) => {
    const id = await world.cardOn(sessionId)
    if (!world.claimed.has(sessionId)) {
      world.host.claimSession(sessionId, world.window)
      world.claimed.add(sessionId)
    }
    await world.host.respondPermission(sessionId, id, { outcome: 'allow' }, world.window)
    await waitFor(
      () => world.ledger(sessionId).some((event) => event.type === 'turn'),
      'the turn to reach its own terminal',
    )
  }
  world.busy = async (sessionId, handle, by = world.window) => {
    await world.host.send(sessionId, 'a long piece of work', by)
    await waitFor(
      () => handle.status() === 'waiting_permission',
      'the turn to park on its permission card',
    )
  }
  beforeEach(() => {
    if (options.clockStart !== undefined) world.clock = options.clockStart
    world.userData = mkdtempSync(join(tmpdir(), `brobot2-${options.prefix}-`))
    world.root = mkdtempSync(join(tmpdir(), `brobot2-${options.prefix}-root-`))
    world.db = openDatabase(join(world.userData, 'brobot2.sqlite'))
    applyMigrations(world.db, migrationsFolder)
    world.store = createSessionStore(
      world.db,
      options.clockStart === undefined ? undefined : world.tick,
    )
    world.handed = []
    world.issued = new FakeProviderSessions()
    world.hosts = []
    world.handles = []
    world.claimed = new Set()
    world.pairs = 0
    counter = 0
    world.host = world.buildHost()
    world.window = new RecordingSink('webContents:1', options.aPersonIsBehindIt)
  })
  afterEach(async () => {
    options.beforeClose?.()
    for (const built of world.hosts) await built.closeAll()
    world.db.close()
    for (const dir of [world.userData, world.root]) rmSync(dir, { recursive: true, force: true })
  })
  world.rowsOf = <Type extends TranscriptEvent['type']>(
    sessionId: string,
    type: Type,
  ): { ordinal: number; event: Extract<TranscriptEvent, { type: Type }> }[] =>
    world.store
      .events(sessionId)
      .filter((entry) => entry.event.type === type)
      .map((entry) => ({
        ordinal: entry.ordinal,
        event: entry.event as Extract<TranscriptEvent, { type: Type }>,
      }))

  const pendingCardOn = (sessionId: string): string | null => {
    const events = world.ledger(sessionId)
    const answered = new Set(
      events.filter((event) => event.type === 'user_decision').map((event) => event.requestId),
    )
    const pending = events
      .filter((event) => event.type === 'permission_request')
      .filter((event) => !answered.has(event.id))
      .at(-1)
    return pending?.id ?? null
  }

  const answerCard = async (sessionId: string, card: string): Promise<void> => {
    const decision = { outcome: 'allow' } as const
    try {
      await world.host.respondPermission(sessionId, card, decision, world.window)
    } catch {
      world.host.claimSession(sessionId, world.window)
      await world.host.respondPermission(sessionId, card, decision, world.window)
    }
  }

  world.unblockUntil = async (sessionId, until, what) => {
    for (let attempt = 0; attempt < 400; attempt++) {
      if (until()) return
      const card = pendingCardOn(sessionId)
      if (card !== null) await answerCard(sessionId, card)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error(`timed out waiting for ${what}`)
  }

  world.toolsOf = (sessionId) => {
    const set = agentToolsFor(world.host, sessionId)
    return {
      set,
      call: async (name, args) =>
        ((await answerOn(set, name, args)).structured ?? {}) as Record<string, unknown>,
      say: (name, args) => textOf(set, name, args),
    }
  }
  world.anAgentRunning = async (profileId, title) => {
    await world.bringIdentityIntoBeing(profileId)
    const parent = await world.personOpens('pm')
    const given = await world
      .toolsOf(parent)
      .call('give_work', newConversationGive(profileId, title, 'work'))
    const child = given['agent']
    if (typeof child !== 'string') throw new Error(`give refused: ${String(given['rail'])}`)
    return child
  }
  return world
}

/** Scratch host options shared by tests that open a chain to ask or stop a question. */
export const questionChainWorldOptions = {
  clockStart: 9_000_000,
  makeRuntime: (
    provider: Provider,
    { handles, issued }: Pick<ToolWatchingWorld, 'handles' | 'issued'>,
  ) => new HandleKeepingRuntime(provider, handles, issued),
  resources: true,
  extraDeps: () => ({ interruptWaitMs: 40 }),
}
