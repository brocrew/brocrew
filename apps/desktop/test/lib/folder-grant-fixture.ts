import { pollUntil } from '../helpers/test-timing'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { RuntimeHost, type CallerIdentity, type RuntimeEventSink } from '../helpers/test-host'
import { agentCallerId, agentToolsFor } from '../../src/main/runtime/agent-tools'
import {
  DEFAULT_PROFILE_ID,
  type RuntimeEventMessage,
  type SessionLiveness,
  type SessionLivenessMessage,
} from '../../src/shared/runtime-ipc'
import { ProviderDouble, anOpenGate } from './provider-double'
import { syntheticProviderHome, neutralHostDeps, fixtureLaunches } from './host-fixture'
import { theFirstFreeName } from './the-first-free-name'

/** The rig the folder-grant tests share: a real host and ledger over the provider double. */
export class PersonWindow implements RuntimeEventSink {
  readonly aPersonIsBehindIt = true
  readonly messages: RuntimeEventMessage[] = []
  readonly liveness: SessionLivenessMessage[] = []
  alive = true
  constructor(readonly ownerId: string) {}
  send(message: RuntimeEventMessage): void {
    this.messages.push(message)
  }
  sendLiveness(message: SessionLivenessMessage): void {
    this.liveness.push(message)
  }
  latest(sessionId: string): SessionLiveness | undefined {
    return this.liveness.filter((one) => one.sessionId === sessionId).at(-1)?.liveness
  }
}

export interface FolderGrantRig {
  scratch: string
  userData: string
  workspace: string
  repoA: string
  repoB: string
  db: AppDatabase
  store: SessionStore
  host: RuntimeHost
  handles: FakeSessionHandle[]
  window: PersonWindow
}

/** Registers the hooks inside the caller's `describe`; `made` takes each test's fresh rig. */
export function useFolderGrantRig(prefix: string, made: (rig: FolderGrantRig) => void) {
  let scratch: string
  let userData: string
  let workspace: string
  let repoA: string
  let repoB: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let window: PersonWindow
  let counter: number

  const build = (): RuntimeHost => {
    const sessions = new FakeProviderSessions()
    return new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, handles, sessions, anOpenGate()),
      prepareProviderHome: syntheticProviderHome(() => userData),
      ...fixtureLaunches(() => userData),
      newSessionId: () => `sess_${String(++counter)}`,
    })
  }

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), prefix))
    userData = join(scratch, 'userData')
    workspace = join(scratch, 'workspace')
    repoA = join(scratch, 'repo-a')
    repoB = join(scratch, 'repo-b')
    for (const folder of [userData, workspace, repoA, repoB, join(scratch, 'home', '.codex')]) {
      mkdirSync(folder, { recursive: true })
    }
    const here = dirname(fileURLToPath(import.meta.url))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, join(here, '../../src/main/db/migrations'))
    store = createSessionStore(db, Date.now, undefined, theFirstFreeName)
    handles = []
    counter = 0
    host = build()
    window = new PersonWindow('webContents:1')
    made({ scratch, userData, workspace, repoA, repoB, db, store, host, handles, window })
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(scratch, { recursive: true, force: true })
  })

  const speakingAs = (sessionId: string): CallerIdentity => ({ ownerId: agentCallerId(sessionId) })
  /** Where a folder really is — what the provider is handed (`/var` is a link on macOS). */
  const real = (path: string): string => realpathSync.native(path)

  const waitFor = (what: string, done: () => boolean) =>
    pollUntil(done, what, { timeoutMs: 4000, intervalMs: 5 })

  /**
   * A giver in a person's window, with each helper agent in existence first, on one provider and
   * one approval mode. `auto` turns end alone; `ask` turns park on a card.
   */
  async function aGiver(
    approvalMode: 'auto' | 'ask' = 'auto',
    provider: Provider = 'codex',
    helpers: readonly string[] = ['pm'],
  ): Promise<string> {
    for (const profileId of helpers) {
      const made = await host.createSession(
        { provider, profileId, cwd: workspace, approvalMode },
        window,
      )
      await host.close(made.sessionId, window)
    }
    const { sessionId } = await host.createSession(
      { provider, profileId: DEFAULT_PROFILE_ID, cwd: workspace, approvalMode },
      window,
    )
    return sessionId
  }

  const turnsOf = (id: string): TranscriptEvent[] =>
    store.events(id).flatMap((entry) => (entry.event.type === 'user_turn' ? [entry.event] : []))
  const turnsEnded = (id: string): number =>
    store.events(id).filter((entry) => entry.event.type === 'turn').length
  const sentOf = (id: string): string[] =>
    turnsOf(id).map((event) => (event.type === 'user_turn' ? (event.sent ?? event.text) : ''))
  /** Every turn handed to it so far has ended. */
  const allTurnsEnded = (id: string): boolean => turnsEnded(id) >= turnsOf(id).length
  const handleOf = (owner: string): FakeSessionHandle => {
    const ref = store.find(owner)?.ref.sessionId
    const found = handles.filter((one) => one.ref?.sessionId === ref).at(-1)
    if (found === undefined) throw new Error(`no handle for ${owner}`)
    return found
  }
  const cardsOf = (id: string): string[] =>
    store
      .events(id)
      .flatMap((entry) => (entry.event.type === 'permission_request' ? [entry.event.id] : []))

  /** A conversation's own call of one of this app's tools, as its model makes it. */
  const callAs = async (sessionId: string, name: string, args: Record<string, unknown>) => {
    const found = agentToolsFor(host, sessionId).tools.find((one) => one.name === name)
    if (found === undefined) throw new Error(`no ${name} tool`)
    return found.call(args)
  }

  return {
    speakingAs,
    real,
    waitFor,
    aGiver,
    turnsEnded,
    sentOf,
    allTurnsEnded,
    handleOf,
    cardsOf,
    callAs,
  }
}
