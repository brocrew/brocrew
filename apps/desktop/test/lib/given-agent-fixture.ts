import type { LaunchedEvent, TranscriptEvent } from '../../src/shared/conversation-events'
import type { UserTurnEvent } from '../../src/shared/human-answer-contracts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach } from 'vitest'
import { type AgentToolset, type StartOptions } from '@brobot2/runtime'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { NO_DISCOVERY } from '../../src/main/adopt/discover-sessions'
import { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { toolsToldInTextFor } from '../../src/main/runtime/agent-tools'
import { readSessionInstructions } from '../../src/main/runtime/instructions'
import { profileBundleSpans, thisConversationSpans } from '../../src/main/runtime/factory-text'
import { publishProfileBundle } from '../../src/main/runtime/profile-bundle'
import { CLAUDE_INSTRUCTIONS_FILE } from '../../src/main/providers/claude/layout.mjs'
import { brobotWorkspace, workspaceOwnFilesIn } from '../../src/main/runtime/workspace'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import { snapshotFor } from '../../src/main/provider-snapshots'
import { RecordingSink, fixtureProviderConfig } from './host-fixture'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../../src/main/db/migrations')

/** A `FakeRuntime` that keeps the handles it issues, so a test can reach the provider end. */
class CapturingRuntime extends FakeRuntime {
  readonly issued: FakeSessionHandle[] = []
  readonly handed: (AgentToolset | undefined)[] = []
  override async start(opts: StartOptions): Promise<FakeSessionHandle> {
    const handle = await super.start(opts)
    this.issued.push(handle)
    this.handed.push(opts.agentTools)
    return handle
  }
}

export function givenAgentFixture() {
  let userData: string
  let project: string
  let db: AppDatabase
  let store: SessionStore
  let hosts: RuntimeHost[]
  let runtimes: CapturingRuntime[]
  let counter: number
  let window: RecordingSink
  /** The provider's own record of a conversation, as the archive would name it — or none. */
  let nativeFile: string | null

  const homeOf = (provider: Provider, profileId: string): string =>
    join(userData, 'provider-homes', profileId, provider)

  const buildHost = (withInstructions = true): RuntimeHost => {
    // One fake per provider, so a conversation closed here can be resumed by the runtime that
    // issued it.
    const byProvider = new Map<Provider, CapturingRuntime>()
    const built = new RuntimeHost({
      store,
      discoverSessions: NO_DISCOVERY,
      nativeTranscriptPath: () => nativeFile,
      exportDirectory: () => join(userData, 'exports'),
      createRuntime: (provider: Provider) => {
        const known = byProvider.get(provider)
        if (known !== undefined) return known
        const runtime = new CapturingRuntime(provider)
        byProvider.set(provider, runtime)
        runtimes.push(runtime)
        return runtime
      },
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = homeOf(provider, profileId ?? 'default')
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider, profileId: string) => homeOf(provider, profileId),
      providerHomesRoot: () => join(userData, 'provider-homes'),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: fixtureProviderConfig,
      whichBuild: () => ({ id: 'abc1234', commit: 'abc1234def', dirty: false, schema: 7 }),
      // `main/index.ts`'s own wiring: the snapshots this build carries.
      providerSnapshot: (provider, model) => snapshotFor(provider, model),
      // `main/index.ts`'s own wiring, copied: compile, publish, read.
      ...(withInstructions
        ? {
            readInstructions: (provider, cwd, providerHome, context) => {
              const composed = profileBundleSpans(context)
              const bundle = publishProfileBundle(provider, providerHome, composed.text)
              const read = readSessionInstructions({
                provider,
                cwd,
                providerHome,
                bundle,
                bundleComposed: composed,
                thisConversation: thisConversationSpans(context, toolsToldInTextFor(provider)),
                workspaceFile: join(brobotWorkspace(userData), CLAUDE_INSTRUCTIONS_FILE),
                workspaceOwnFiles: workspaceOwnFilesIn(userData),
                home: userData,
              })
              return {
                instructions: read.instructions,
                systemHint: read.systemHint ?? undefined,
                ...(read.firstTurnLead === null ? {} : { firstTurnLead: read.firstTurnLead }),
                memoryLoaded: read.memoryLoaded,
                profileFile: read.profileFile,
              }
            },
          }
        : {}),
    })
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-given-'))
    project = join(userData, 'project')
    mkdirSync(project, { recursive: true })
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    store = createSessionStore(db)
    hosts = []
    runtimes = []
    counter = 0
    window = new RecordingSink('webContents:1')
    nativeFile = null
  })

  afterEach(async () => {
    for (const host of hosts) await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  const ledger = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)

  const turnsOf = (sessionId: string): UserTurnEvent[] =>
    ledger(sessionId).filter((event): event is UserTurnEvent => event.type === 'user_turn')

  const launchesOf = (sessionId: string): LaunchedEvent[] =>
    ledger(sessionId).filter((event): event is LaunchedEvent => event.type === 'launched')

  const seedClaudeMemory = (profileId: string, topics: number): void => {
    const dir = join(homeOf('claude', profileId), 'memory')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'MEMORY.md'), '- [Style](style.md) — one line per change\n')
    for (let at = 0; at < topics; at++) {
      writeFileSync(join(dir, `topic-${String(at).padStart(2, '0')}.md`), `Topic ${String(at)}.\n`)
    }
  }

  /**
   * In the throwaway project folder — or, `inTheWorkspace`, in BroBot's own workspace — on the
   * model named, else the one the host names.
   */
  const open = async (
    host: RuntimeHost,
    provider: Provider,
    profileId: string,
    inTheWorkspace = false,
    model?: string,
  ): Promise<string> => {
    const { sessionId } = await host.createSession(
      {
        provider,
        profileId,
        approvalMode: 'auto',
        ...(inTheWorkspace ? {} : { cwd: project }),
        ...(model === undefined ? {} : { model }),
      },
      window,
    )
    return sessionId
  }

  return {
    get userData() {
      return userData
    },
    get project() {
      return project
    },
    get store() {
      return store
    },
    get window() {
      return window
    },
    get runtimes() {
      return runtimes
    },
    set nativeFile(path: string) {
      nativeFile = path
    },
    buildHost,
    homeOf,
    open,
    ledger,
    turnsOf,
    launchesOf,
    seedClaudeMemory,
  }
}
