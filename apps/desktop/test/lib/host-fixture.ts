import '../../../../packages/runtime/test/helpers/runtimes-with-no-host'
import { ClaudeRuntime } from '@brobot2/runtime/claude'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { ClaudeQueryDouble } from './scripted-claude-query'
import { NULL_SESSION_STORE } from './null-session-store'
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import type { AgentState } from '../../src/shared/agent-state-contracts'
import type { PersistedEventInfo, TranscriptEvent } from '../../src/shared/conversation-events'
import { applyMigrations } from '../../src/main/db/migrate'
import { resourcesRoot } from '../../src/main/resources/resources'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import {
  type AgentToolset,
  type RuntimeEvent,
  type SessionHandle,
  type StartOptions,
  type SessionRef,
  type ResumeOptions,
} from '@brobot2/runtime'
import {
  FakeRuntime,
  type FakeSessionHandle,
  type FakeProviderSessions,
} from '@brobot2/runtime/testing'
import { mkdirSync, rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import type { Provider } from '@brobot2/shared'
import { NO_DISCOVERY } from '../../src/main/adopt/discover-sessions'
import {
  type RuntimeEventSink,
  RuntimeHost,
  type TestHostDeps as RuntimeHostDeps,
} from '../helpers/test-host'
import type {
  ProviderConfigInfo,
  RuntimeEventMessage,
  RuntimeStatesMessage,
  ResumableSessionInfo,
  SessionLiveness,
  SessionLivenessMessage,
  UnresumableSessionInfo,
} from '../../src/shared/runtime-ipc'
import { theFirstFreeName } from './the-first-free-name'

/**
 * A window double that keeps everything the host sends it: transcript messages and liveness, in
 * order. A person is behind it unless `aPersonIsBehindIt` says otherwise.
 */
export class RecordingSink implements RuntimeEventSink {
  readonly messages: RuntimeEventMessage[] = []
  readonly liveness: SessionLiveness[] = []
  /** The same liveness changes, each with the session it was addressed to. */
  readonly livenessMessages: SessionLivenessMessage[] = []
  alive = true
  constructor(
    readonly ownerId = 'owner:1',
    readonly aPersonIsBehindIt = true,
  ) {}
  send(message: RuntimeEventMessage): void {
    this.messages.push(message)
  }
  sendLiveness(message: SessionLivenessMessage): void {
    this.liveness.push(message.liveness)
    this.livenessMessages.push(message)
  }
  events(): TranscriptEvent[] {
    return this.messages.map((message) => message.event)
  }
  types(): string[] {
    return this.events().map((event) => event.type)
  }
  ordinals(): number[] {
    return this.messages.map((message) => message.ordinal)
  }
  find<T extends TranscriptEvent['type']>(
    type: T,
  ): Extract<TranscriptEvent, { type: T }> | undefined {
    return this.events().find(
      (event): event is Extract<TranscriptEvent, { type: T }> => event.type === type,
    )
  }
}

/** The desktop test folder, and the migrations every fixture database applies. */
export const testDirectory = join(dirname(fileURLToPath(import.meta.url)), '..')
export const migrationsFolder = join(testDirectory, '../src/main/db/migrations')

export const syntheticProviderHome =
  (rootGetter: () => string) =>
  (provider: Provider, profileId?: string): string => {
    const home = join(rootGetter(), 'provider-homes', profileId ?? 'default', provider)
    mkdirSync(home, { recursive: true })
    return home
  }

export function fixtureProviderConfig(_provider: Provider, home: string): ProviderConfigInfo {
  return {
    home,
    homeEnv: 'CLAUDE_CONFIG_DIR',
    model: 'm',
    authNote: null,
    files: [],
  }
}

export function neutralHostDeps(
  rootGetter: () => string,
): Pick<RuntimeHostDeps, 'discoverSessions' | 'nativeTranscriptPath' | 'exportDirectory'> {
  return {
    discoverSessions: NO_DISCOVERY,
    nativeTranscriptPath: () => null,
    exportDirectory: () => join(rootGetter(), 'exports'),
  }
}

/** A null-store host whose Claude query belongs to the calling test. */
export function hostOverScriptedClaudeQuery(
  userData: string,
  query: ClaudeQueryDouble,
  captureCanUseTool: (callback: NonNullable<Options['canUseTool']> | null) => void,
): RuntimeHost {
  let counter = 0
  const providerHome = (provider: Provider) => join(userData, 'provider-homes', provider)
  return new RuntimeHost({
    store: NULL_SESSION_STORE,
    ...neutralHostDeps(() => userData),
    createRuntime: () =>
      new ClaudeRuntime(
        (params) => {
          captureCanUseTool(params.options.canUseTool ?? null)
          query.cli.listen(params.prompt)
          return query as never
        },
        async () => true,
      ),
    prepareProviderHome: providerHome,
    providerHomePath: providerHome,
    resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
    newSessionId: () => `sess_${++counter}`,
    readProviderConfig: fixtureProviderConfig,
  })
}

export function fixtureHostPaths(
  rootGetter: () => string,
): Required<
  Pick<
    RuntimeHostDeps,
    | 'discoverSessions'
    | 'nativeTranscriptPath'
    | 'exportDirectory'
    | 'resourcesRoot'
    | 'prepareProviderHome'
    | 'providerHomePath'
    | 'resolveCwd'
  >
> {
  return {
    ...neutralHostDeps(rootGetter),
    resourcesRoot: () => resourcesRoot(rootGetter()),
    prepareProviderHome: syntheticProviderHome(rootGetter),
    ...launchPaths(rootGetter),
  }
}

function launchPaths(
  rootGetter: () => string,
): Pick<RuntimeHostDeps, 'providerHomePath' | 'resolveCwd'> {
  return {
    providerHomePath: (provider) => join(rootGetter(), 'provider-homes', provider),
    resolveCwd: (sessionId, requested) => resolveSessionCwd(rootGetter(), sessionId, requested),
  }
}

/** A host's provider homes and session folders under the root, and the fixture provider configuration. */
export function fixtureLaunches(rootGetter: () => string) {
  return { ...launchPaths(rootGetter), readProviderConfig: fixtureProviderConfig }
}

/**
 * What one host's launches need: its provider homes and session folders under the root, numbered
 * session ids from `sess_1`, the clock, and the fixture provider configuration.
 */
export function numberedLaunches(rootGetter: () => string, now: () => number) {
  let counter = 0
  return {
    ...launchPaths(rootGetter),
    newSessionId: () => `sess_${++counter}`,
    now,
    readProviderConfig: fixtureProviderConfig,
  }
}

export function numberedFixtureHostPaths(rootGetter: () => string, now: () => number) {
  return { ...fixtureHostPaths(rootGetter), ...numberedLaunches(rootGetter, now) }
}

export function latestToolset(handed: readonly AgentToolset[]): AgentToolset {
  const last = handed.at(-1)
  if (last === undefined) throw new Error('no toolset was handed to that launch')
  return last
}

export function fixtureConversationReaders(
  current: () => {
    host: Pick<RuntimeHost, 'resumableSessions' | 'unresumableSessions'>
    pushed: RuntimeStatesMessage[]
  },
) {
  const saidOf = (id: string): { conversation: string; state: AgentState }[] =>
    current()
      .pushed.flatMap((message) => message.moved)
      .filter((one) => one.conversation === id)
  const lastSaid = (id: string): AgentState | undefined => saidOf(id).at(-1)?.state
  const listed = (id: string): ResumableSessionInfo | UnresumableSessionInfo | undefined => {
    const { host } = current()
    return [...host.resumableSessions(), ...host.unresumableSessions()].find(
      (row) => row.sessionId === id,
    )
  }
  const runningOf = (id: string): string | undefined => listed(id)?.running
  return { saidOf, lastSaid, listed, runningOf }
}

export function fixtureTurnCounts(currentStore: () => Pick<SessionStore, 'events'>) {
  const { ledger } = fixtureLedger(currentStore)
  const turnsIn = (sessionId: string): number =>
    ledger(sessionId).filter((event) => event.type === 'turn').length
  const userTurnsIn = (sessionId: string): number =>
    ledger(sessionId).filter((event) => event.type === 'user_turn').length
  return { ledger, turnsIn, userTurnsIn }
}

/** A store's ledger read back, and the recorded moment of the one row that matches. */
export function fixtureLedger(currentStore: () => Pick<SessionStore, 'events'>) {
  const ledger = (sessionId: string): TranscriptEvent[] =>
    currentStore()
      .events(sessionId)
      .map((entry) => entry.event)
  const momentOf = (
    sessionId: string,
    matches: (event: TranscriptEvent) => boolean,
    what: string,
  ): number => {
    const found = currentStore()
      .events(sessionId)
      .filter((entry) => matches(entry.event))
    if (found.length !== 1) throw new Error(`expected exactly one ${what}, found ${found.length}`)
    return (found[0] as PersistedEventInfo).at
  }
  return { ledger, momentOf }
}

type FixtureHost = Pick<RuntimeHost, 'closeAll'>

/** Teardown for fixtures that stop at the first failed close. */
export async function closeHostFixtureFailFast(
  hosts: readonly FixtureHost[],
  db: Pick<import('../../src/main/db/connection').AppDatabase, 'close'>,
  ...folders: string[]
): Promise<void> {
  for (const host of hosts) await host.closeAll()
  db.close()
  for (const dir of folders) rmSync(dir, { recursive: true, force: true })
}

/** Close the fixture hosts before their database and owned directories. */
export async function closeHostFixture(
  host: FixtureHost | readonly FixtureHost[],
  db: Pick<import('../../src/main/db/connection').AppDatabase, 'close'>,
  ...folders: string[]
): Promise<void> {
  const failures: unknown[] = []
  for (const fixture of 'closeAll' in host ? [host] : host) {
    try {
      await fixture.closeAll()
    } catch (error) {
      failures.push(error)
    }
  }
  try {
    db.close()
  } catch (error) {
    failures.push(error)
  }
  for (const folder of folders) {
    try {
      rmSync(folder, { recursive: true, force: true })
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, 'Fixture teardown failed')
}

export class ObservedProviderLaunches extends FakeRuntime {
  constructor(
    provider: Provider,
    sessions: FakeProviderSessions,
    private readonly observe: (
      kind: 'start' | 'resume',
      options: StartOptions | ResumeOptions,
      handle: FakeSessionHandle,
    ) => void,
  ) {
    super(provider, { sessions })
  }

  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    const handle = await super.start(options)
    this.observe('start', options, handle)
    return handle
  }

  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    const handle = await super.resume(ref, options)
    this.observe('resume', options, handle)
    return handle
  }
}

/** A `FakeRuntime` that keeps the handles it issues, so a test can reach the provider end. */
export class CapturingRuntime extends FakeRuntime {
  readonly issued: FakeSessionHandle[] = []
  override async start(opts: StartOptions): Promise<FakeSessionHandle> {
    const handle = await super.start(opts)
    this.issued.push(handle)
    return handle
  }
  /** The provider end of the session started most recently. */
  latest(): FakeSessionHandle {
    const handle = this.issued.at(-1)
    if (handle === undefined) throw new Error('no session has been started on this runtime')
    return handle
  }
}

/**
 * What a host over capturing runtimes needs to launch: one runtime per provider, held in `runtimes`,
 * provider homes under the root, a requested folder or a scratch one, and the fixture configuration.
 */
export function capturingLaunches(root: string, runtimes: Map<Provider, CapturingRuntime>) {
  const providerHomePath = (provider: Provider): string => join(root, 'provider-homes', provider)
  return {
    createRuntime: (provider: Provider): CapturingRuntime => {
      const held = runtimes.get(provider) ?? new CapturingRuntime(provider)
      runtimes.set(provider, held)
      return held
    },
    prepareProviderHome: (provider: Provider): string => {
      const home = providerHomePath(provider)
      mkdirSync(home, { recursive: true })
      return home
    },
    providerHomePath,
    resolveCwd: (sessionId: string, requested?: string | null): string =>
      requested ?? join(root, 'scratch', sessionId),
    readProviderConfig: fixtureProviderConfig,
  }
}

export function fixtureFolder(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

export function fixtureDatabase(userData: string) {
  const db = openDatabase(join(userData, 'brobot2.sqlite'))
  applyMigrations(db, migrationsFolder)
  return db
}

export type { TranscriptEvent } from '../../src/shared/conversation-events'

export { waitFor, settleTurns as settleFixtureTurns } from '../helpers/test-timing'

export function fixtureStoreStatements(prefix: string) {
  const folder = fixtureFolder(prefix)
  const db = fixtureDatabase(folder)
  const prepared: string[] = []
  const prepare = db.prepare.bind(db)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    prepared.push(sql)
    return prepare(sql)
  }) as typeof db.prepare
  const store = createSessionStore(db, () => 1, undefined, theFirstFreeName)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = prepare
  return {
    folder,
    db,
    store,
    prepared,
    close: () => {
      db.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/** A handle whose stream the test pushes into, one event at a time. */
export function pushable(handle: SessionHandle): {
  readonly handle: SessionHandle
  push: (event: RuntimeEvent) => void
} {
  const waiting: RuntimeEvent[] = []
  let wake: (() => void) | null = null
  const proxied = new Proxy(handle, {
    get(target, property) {
      if (property === 'events') {
        return () => ({
          async *[Symbol.asyncIterator]() {
            for (;;) {
              while (waiting.length > 0) yield waiting.shift() as RuntimeEvent
              await new Promise<void>((resolve) => {
                wake = resolve
              })
            }
          },
        })
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value
    },
  })
  return {
    handle: proxied,
    push: (event) => {
      waiting.push(event)
      wake?.()
      wake = null
    },
  }
}

/** The connection and model a test names for a new conversation, one per provider. */
export const aCodexChoice = {
  provider: 'codex',
  connectionId: 'codex:sign-in',
  model: 'fake-codex-a',
} as const
export const aClaudeChoice = {
  provider: 'claude',
  connectionId: 'claude:sign-in',
  model: 'fake-claude-a',
} as const
export const chosenClaude = {
  ...aClaudeChoice,
  model: 'default',
  reasoningEffort: 'medium',
} as const

/** A window the runtime host writes to: it records the messages it is sent and ignores liveness. */
export class MessagesOnlySink implements RuntimeEventSink {
  readonly aPersonIsBehindIt = true
  readonly messages: RuntimeEventMessage[] = []
  alive = true
  constructor(readonly ownerId: string) {}
  send(message: RuntimeEventMessage): void {
    this.messages.push(message)
  }
  sendLiveness(): void {}
}

/** A window that discards what it is sent and ignores liveness. */
export class DiscardingSink implements RuntimeEventSink {
  alive = true
  constructor(
    readonly ownerId = 'owner:1',
    readonly aPersonIsBehindIt = false,
  ) {}
  send(): void {}
  sendLiveness(): void {}
}
