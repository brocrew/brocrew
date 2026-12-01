import { newConversationGive } from './lib/give-fixture'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { SessionInstructions } from '../src/shared/instruction-contracts'
import type { UserTurnEvent } from '../src/shared/human-answer-contracts'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import { type AgentToolset, type StartOptions } from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { RuntimeHost } from './helpers/giver-notice-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { theMessagesOf } from '../src/shared/runtime-ipc'
import { ProviderDouble, anOpenGate, type ResumeGate } from './lib/provider-double'
import { RecordingSink as WindowSink } from './lib/host-fixture'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

/** ⚑ A window: the one surface a person's words come through. */
class RecordingSink extends WindowSink {
  /** What a window was last told this conversation holds, in the order it is held. */
  held(sessionId: string): string[] {
    const last = this.livenessMessages.filter((one) => one.sessionId === sessionId).at(-1)
    return (last?.liveness.queued ?? []).map((one) => one.text)
  }
}

/** ⚑ What a test chooses about the provider double, per app. */
interface TheShape {
  readonly toolsets: AgentToolset[]
  /** A Codex conversation compacts on request, as its adapter does (`R59`). */
  compacts: boolean
  /** An interrupt resolves once the stopped turn's terminal is delivered, as Claude's does. */
  claudeOrdering: boolean
}

class TheProvider extends ProviderDouble {
  constructor(
    provider: Provider,
    handles: FakeSessionHandle[],
    sessions: FakeProviderSessions,
    gate: ResumeGate,
    private readonly shape: TheShape,
  ) {
    super(provider, handles, sessions, gate)
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    const handle = await super.start(options)
    if (options.agentTools) this.shape.toolsets.push(options.agentTools)
    if (this.shape.compacts && handle.ref.provider === 'codex') handle.compactsOnRequest()
    if (this.shape.claudeOrdering) {
      // ⚠️ **`FakeRuntime` cannot reproduce Claude's order on its own**: its interrupt only sets a
      // flag, and the turn ends a hop later, after the verb has already resumed. Claude's adapter ends
      // the turn INSIDE `interrupt()`, so the idle a flush waits for lands while the session really is
      // idle. Held open here until the terminal has been delivered, which is the order the real
      // adapter hands its caller (`queued-message.test.ts`' JUMP case).
      const interrupt = handle.interrupt.bind(handle)
      Object.defineProperty(handle, 'interrupt', {
        value: async (...args: Parameters<FakeSessionHandle['interrupt']>) => {
          await interrupt(...args)
          for (let i = 0; i < 40 && handle.status() !== 'idle'; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 5))
          }
          await new Promise((resolve) => setTimeout(resolve, 5))
        },
        configurable: true,
      })
    }
    return handle
  }
}

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** ⚑ A real macrotask pause, so a negative is measured after whatever was queued has run. */
const letItSettle = async (ticks = 20): Promise<void> => {
  for (let i = 0; i < ticks; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
}

type HostOptions = ConstructorParameters<typeof RuntimeHost>[0]

/** ⛔ This file is about a turn, never about what a launch is told: the reader injects nothing. */
const NOTHING_INJECTED: SessionInstructions = {
  injected: [],
  agentMemory: [],
  provider: [],
  refused: [],
  note: '',
  recallsReported: false,
  writesReported: true,
  composed: null,
}

class TheApp {
  readonly userData = mkdtempSync(join(tmpdir(), 'brobot2-d027-'))
  readonly root = mkdtempSync(join(tmpdir(), 'brobot2-d027-root-'))
  readonly db: AppDatabase
  readonly store: SessionStore
  readonly handles: FakeSessionHandle[] = []
  readonly shape: TheShape = { toolsets: [], compacts: false, claudeOrdering: false }
  readonly window = new RecordingSink(sinkOwnerId({ id: 1 }))
  host: RuntimeHost
  private readonly issued = new FakeProviderSessions()
  private readonly hosts: RuntimeHost[] = []
  private counter = 0

  constructor() {
    this.db = openDatabase(join(this.userData, 'brobot2.sqlite'))
    applyMigrations(this.db, migrationsFolder)
    this.store = createSessionStore(this.db)
    this.host = this.buildHost()
  }

  /** ⚑ A host over this app's ledger — a second one is a launch after a quit. */
  buildHost(over: Partial<HostOptions> = {}): RuntimeHost {
    const built = new RuntimeHost({
      store: this.store,
      discoverSessions: NO_DISCOVERY,
      nativeTranscriptPath: () => null,
      exportDirectory: () => join(this.userData, 'exports'),
      resourcesRoot: () => resourcesRoot(this.userData),
      createRuntime: (provider: Provider) =>
        new TheProvider(provider, this.handles, this.issued, anOpenGate(), this.shape),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = join(this.userData, 'provider-homes', profileId ?? 'default', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) => join(this.userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(this.userData, sessionId, requested),
      newSessionId: () => `sess_${String(++this.counter)}`,
      commandListWaitMs: 200,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
      ...over,
    })
    this.hosts.push(built)
    return built
  }

  async dispose(): Promise<void> {
    // ⚑ The newest host first: it is the one that still runs what a quit left.
    for (const built of [...this.hosts].reverse()) await built.closeAll()
    this.db.close()
    for (const dir of [this.userData, this.root]) rmSync(dir, { recursive: true, force: true })
  }

  // ── what the ledger holds ───────────────────────────────────────────────────────────────────

  ledger(sessionId: string): TranscriptEvent[] {
    return this.store.events(sessionId).map((entry) => entry.event)
  }
  rows<T extends TranscriptEvent['type']>(
    sessionId: string,
    type: T,
  ): Extract<TranscriptEvent, { type: T }>[] {
    return this.ledger(sessionId).filter(
      (event): event is Extract<TranscriptEvent, { type: T }> => event.type === type,
    )
  }
  turns(sessionId: string): UserTurnEvent[] {
    return this.rows(sessionId, 'user_turn')
  }
  /** ⚑ Each message of each turn, by the one reader of a turn's messages. */
  read(sessionId: string): string[] {
    return this.turns(sessionId).flatMap((turn) => theMessagesOf(turn).map((one) => one.text))
  }
  /** ⚑ What a conversation's provider was handed, as the double echoes it. */
  echoes(sessionId: string): string[] {
    return this.rows(sessionId, 'assistant_message')
      .map((event) => event.text)
      .filter((text) => text.startsWith('echo: '))
  }
  cards(sessionId: string): string[] {
    return this.rows(sessionId, 'permission_request').map((event) => event.id)
  }
  /** ⚑ `message_unqueued` as `[words, reason]`, in the order they were written. */
  endings(sessionId: string): [string, string][] {
    return this.rows(sessionId, 'message_unqueued').map((event) => [event.text, event.reason])
  }
  /** ⚑ The ledger as `type` or `type:reason`, to read the order rows were written in. */
  order(sessionId: string): string[] {
    return this.ledger(sessionId).map((event) =>
      event.type === 'message_unqueued' ? `${event.type}:${event.reason}` : event.type,
    )
  }

  // ── what a person does ──────────────────────────────────────────────────────────────────────

  /** ⚑ A conversation whose first turn is parked on its card: something running to wait behind. */
  async busySession(provider: Provider = 'claude', first = 'the first thing'): Promise<string> {
    const { sessionId } = await this.host.createSession(
      { provider, approvalMode: 'ask', cwd: this.root },
      this.window,
    )
    await this.host.send(sessionId, first, this.window)
    await waitFor(() => this.cards(sessionId).length === 1, 'the first turn to park on its card')
    return sessionId
  }

  /** ⚑ Hold a message and hand back its name; it throws when the message went straight out. */
  async queueNamed(sessionId: string, text: string): Promise<string> {
    const outcome = await this.host.queueMessage(sessionId, text, this.window)
    if (outcome.outcome !== 'queued') {
      throw new Error(`expected "${text}" to be held; it was ${outcome.outcome}`)
    }
    return outcome.messageId
  }

  /** ⚑ The person answers the newest card: the turn parked on it ends. */
  async answerTheNewestCard(sessionId: string): Promise<void> {
    const card = this.cards(sessionId).at(-1)
    if (card === undefined) throw new Error(`${sessionId} is not parked on a card`)
    await this.host.respondPermission(sessionId, card, { outcome: 'allow' }, this.window)
  }

  /** ⚑ …and waits for the turn that goes next to park on a card of its own. */
  async passToTheNextTurn(sessionId: string): Promise<void> {
    const before = this.cards(sessionId).length
    await this.answerTheNewestCard(sessionId)
    await waitFor(() => this.cards(sessionId).length > before, 'the next turn to park')
  }

  /** ⚑ Plant a row by hand, the way a ledger another build wrote can hold it. */
  plant(sessionId: string, type: string, payload: string): void {
    const next =
      (
        this.db
          .prepare(`SELECT MAX(ordinal) AS max FROM events WHERE session_id = ?`)
          .get(sessionId) as { max: number | null }
      ).max ?? 0
    this.db
      .prepare(
        `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         VALUES (?, ?, 0, ?, ?, ?, ?)`,
      )
      .run(`evt_plant_${sessionId}_${String(next + 1)}`, sessionId, next + 1, type, payload, 1)
  }

  // ── the agents' doors ───────────────────────────────────────────────────────────────────────

  async personOpens(profileId: string): Promise<{ id: string; tools: AgentToolset }> {
    const { sessionId } = await this.host.createSession(
      { provider: 'claude', profileId, approvalMode: 'ask', cwd: this.root },
      this.window,
    )
    const tools = this.shape.toolsets.at(-1)
    if (tools === undefined) throw new Error('no toolset was handed to that launch')
    return { id: sessionId, tools }
  }

  /** ⚑ The doors an agent holds, by its conversation. */
  toolsFor(caller: string): AgentToolset {
    return agentToolsFor(this.host, caller)
  }

  /** ⚑ A PM a person opened, a worker it gave a piece (its brief is the worker's first turn), and a peer. */
  async aPmItsWorkerAndAPeer(brief = 'build it') {
    await this.host.close((await this.personOpens('worker')).id, this.window)
    const pm = await this.personOpens('pm')
    const given = await callOn(
      pm.tools,
      'give_work',
      newConversationGive('worker', 'the index', brief),
    )
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    const worker = given.agent as string
    return { pm, worker, label: given.label as string }
  }

  /** ⚑ Let the turn parked on its card finish — the window takes the conversation first. */
  async letTheTurnFinish(sessionId: string): Promise<void> {
    await waitFor(() => this.cards(sessionId).length > 0, 'a card to answer')
    try {
      this.host.claimSession(sessionId, this.window)
    } catch (error) {
      const why = (error as { cause?: { unavailable?: string } }).cause?.unavailable
      if (why !== 'already-open') throw error
    }
    await this.answerTheNewestCard(sessionId)
  }
}

const callFull = async (
  toolset: AgentToolset,
  name: ToolName,
  args: Record<string, unknown> = {},
): Promise<{ structured: Record<string, unknown>; text: string }> => {
  const tool = toolset.tools.find((one) => one.name === name)
  if (tool === undefined) throw new Error(`no such tool: ${name}`)
  const result = await tool.call(args)
  return { structured: result.structured as Record<string, unknown>, text: result.text }
}
const callOn = async (
  toolset: AgentToolset,
  name: ToolName,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> => (await callFull(toolset, name, args)).structured

export { TheApp, callFull, callOn, letItSettle, NOTHING_INJECTED, waitFor, type HostOptions }
