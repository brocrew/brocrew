import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../../src/main/db/connection'
import { createSessionStore } from '../../src/main/db/session-store'
import { applyMigrations } from '../../src/main/db/migrate'
import { resourcesRoot } from '../../src/main/resources/resources'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import {
  FakeRuntime,
  type FakeSessionHandle,
  type FakeProviderSessions,
  type StartOptions,
  type SessionRef,
  type ResumeOptions,
} from '@brobot2/runtime'
import { mkdirSync, rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import type { Provider } from '@brobot2/shared'
import { NO_DISCOVERY } from '../../src/main/adopt/discover-sessions'
import type { RuntimeEventSink, RuntimeHostDeps } from '../../src/main/runtime/runtime-host'
import type { ProviderConfigInfo, RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { createDatabaseCompletionOrder } from '../../src/main/database/frontend/completion-order'
import { createSqliteWorkCommands } from '../../src/main/database/sqlite/work'
import { createSqliteAgentNotes } from '../../src/main/database/sqlite/agents/own-notes'
import { asyncCatalogue } from '../../src/main/database/sqlite/ledger/catalogue'
import { asyncSessionModels } from '../../src/main/database/sqlite/agents/model-facet'
import { createSqliteSessionAdoption } from '../../src/main/database/sqlite/agents/session-adoption'
import { createSqliteLedgerPages } from '../../src/main/database/sqlite/ledger/pages'
import { createSqliteWorkerTerminalReader } from '../../src/main/database/sqlite/ledger/worker-terminals'
import { createSqliteProviderCards } from '../../src/main/database/sqlite/ledger/provider-cards'
import { createSqliteHistoryPages } from '../../src/main/database/sqlite/ledger/history-pages'
import { createSqliteDigestReader } from '../../src/main/database/sqlite/ledger/digest-reading'
import { createSqliteAttachments } from '../../src/main/database/sqlite/ledger/attachments'
import type { WorkspaceBooks } from '../../src/main/database/workspace'

type FixtureDatabaseDeps = Pick<
  RuntimeHostDeps,
  | 'attachments'
  | 'digest'
  | 'catalogue'
  | 'sessionModels'
  | 'sessionAdoption'
  | 'ledger'
  | 'historyPages'
  | 'work'
  | 'notes'
  | 'databaseCompletions'
>
type FixtureHostInput = Omit<RuntimeHostDeps, keyof FixtureDatabaseDeps> &
  Partial<FixtureDatabaseDeps> & {
    readonly workspace?: WorkspaceBooks
  }

const fixtureDatabaseBindings = new WeakMap<
  RuntimeHostDeps['store'],
  {
    readonly completions: RuntimeHostDeps['databaseCompletions']
    readonly workspace: WorkspaceBooks | undefined
  }
>()

/** Bind real facets to a fixture's writer without replacing its supplied module or legacy seams. */
export function fixtureHostDeps(
  input: FixtureHostInput,
): RuntimeHostDeps & { readonly workspace?: WorkspaceBooks } {
  const { store } = input
  let binding = fixtureDatabaseBindings.get(store)
  if (binding === undefined) {
    binding = {
      completions: input.databaseCompletions ?? createDatabaseCompletionOrder(),
      workspace: input.workspace,
    }
    fixtureDatabaseBindings.set(store, binding)
  } else {
    if (
      input.databaseCompletions !== undefined &&
      input.databaseCompletions !== binding.completions
    )
      throw new Error('fixture hosts using the same store must share the database completion order')
    if (input.workspace !== binding.workspace)
      throw new Error('fixture hosts using the same store must share the explicit workspace owner')
  }
  return {
    ...input,
    ...(input.workspace === undefined
      ? {}
      : {
          usageKept: input.usageKept ?? input.workspace.usageKept,
          signInChanges: input.signInChanges ?? input.workspace.signInChanges,
        }),
    attachments: input.attachments ?? createSqliteAttachments(store),
    digest: input.digest ?? createSqliteDigestReader(store),
    catalogue: input.catalogue ?? asyncCatalogue(store),
    sessionModels: input.sessionModels ?? asyncSessionModels(store),
    sessionAdoption:
      input.sessionAdoption ?? createSqliteSessionAdoption(store, input.newSessionId),
    ledger: input.ledger ?? {
      ...createSqliteLedgerPages(store),
      async scheduleEvidenceRows(sessionId) {
        return store.scheduleEvidenceRows(sessionId)
      },
      async lastStatusAt(sessionId) {
        return store.lastStatusAt(sessionId)
      },
      ...createSqliteWorkerTerminalReader(store),
      ...createSqliteProviderCards(store),
    },
    historyPages: input.historyPages ?? createSqliteHistoryPages(store),
    work: input.work ?? createSqliteWorkCommands(store, input.now),
    notes: input.notes ?? createSqliteAgentNotes(store),
    databaseCompletions: binding.completions,
  }
}

export class RecordingSink implements RuntimeEventSink {
  readonly aPersonIsBehindIt = true
  readonly messages: RuntimeEventMessage[] = []
  alive = true
  constructor(readonly ownerId: string) {}
  send(message: RuntimeEventMessage): void {
    this.messages.push(message)
  }
  sendLiveness(): void {}
}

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

export function fixtureHostPaths(
  rootGetter: () => string,
): Pick<
  RuntimeHostDeps,
  | 'discoverSessions'
  | 'nativeTranscriptPath'
  | 'exportDirectory'
  | 'resourcesRoot'
  | 'prepareProviderHome'
  | 'providerHomePath'
  | 'resolveCwd'
> {
  return {
    ...neutralHostDeps(rootGetter),
    resourcesRoot: () => resourcesRoot(rootGetter()),
    prepareProviderHome: syntheticProviderHome(rootGetter),
    providerHomePath: (provider) => join(rootGetter(), 'provider-homes', provider),
    resolveCwd: (sessionId, requested) => resolveSessionCwd(rootGetter(), sessionId, requested),
  }
}

/** Close the fixture host before its database and owned directories. */
export async function closeHostFixture(
  host: Pick<import('../../src/main/runtime/runtime-host').RuntimeHost, 'closeAll'>,
  db: Pick<import('../../src/main/db/connection').AppDatabase, 'close'>,
  ...folders: string[]
): Promise<void> {
  await host.closeAll()
  db.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
}

/** ⚑ A reopen the test can hold at the provider: `hold` is awaited by every `resume`. */
export interface ResumeGate {
  hold: Promise<void> | null
  entered: number
}

export class ProviderDouble extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly handles: FakeSessionHandle[],
    sessions: FakeProviderSessions,
    private readonly resumeGate: ResumeGate,
  ) {
    super(provider, { sessions })
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    const handle = await super.start(options)
    this.handles.push(handle)
    return handle
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    this.resumeGate.entered += 1
    if (this.resumeGate.hold !== null) await this.resumeGate.hold
    const handle = await super.resume(ref, options)
    this.handles.push(handle)
    return handle
  }
}

export function fixtureFolder(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

export function fixtureDatabase(userData: string) {
  const db = openDatabase(join(userData, 'brobot2.sqlite'))
  applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../../src/main/db/migrations'))
  return db
}

export type { TranscriptEvent } from '../../src/shared/conversation-events'

export async function waitFor(predicate: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${what}`)
}

export async function settleFixtureTurns(rounds: number, delay: number): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setTimeout(resolve, delay))
  }
}

export function fixtureStoreStatements(prefix: string) {
  const folder = fixtureFolder(prefix)
  const db = fixtureDatabase(folder)
  const prepared: string[] = []
  const prepare = db.prepare.bind(db)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    prepared.push(sql)
    return prepare(sql)
  }) as typeof db.prepare
  createSessionStore(db, () => 1)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = prepare
  return {
    db,
    prepared,
    close: () => {
      db.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}
