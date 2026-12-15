import {
  aGiverWaitingOnItsHelper,
  addressedGive,
  givePagesToNewWorker,
  newConversationGive,
} from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import type { AgentState } from '../src/shared/agent-state-contracts'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { seedHistoricalSuccessor } from './lib/historical-replacement'
import type { PieceRow } from '../src/shared/task-contracts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest'
import { answerTheCatalogue } from './dom/answered-catalogue'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type {
  AgentToolset,
  ApprovalMode,
  ResumeOptions,
  SessionRef,
  StartOptions,
} from '@brobot2/runtime'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/test-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import {
  DEFAULT_PROFILE_ID,
  type ResumableSessionInfo,
  type RuntimeStatesMessage,
  type UnresumableSessionInfo,
} from '../src/shared/runtime-ipc'
import {
  RecordingSink,
  syntheticProviderHome,
  neutralHostDeps,
  fixtureProviderConfig,
  settleFixtureTurns,
} from './lib/host-fixture'
import { ProviderDouble, anOpenGate, type ResumeGate } from './lib/provider-double'
import { callOn, wholeAnswerOn as fullCall } from './helpers/call-tool'
import { ADA, ALI, WAITING_ON_ADA, WAITING_ON_ALI } from './helpers/the-holders-a-giver-names'

// The window names providers as the catalogue supplies them.
beforeAll(answerTheCatalogue)

/**
 * # D-036 · a giver says who holds the work it gave out
 *
 * ## What this file pins, and why it is its own file
 *
 * D-036 gave the one state a seventh arm, `waiting-on-a-worker`: a conversation that is otherwise
 * idle while a piece it gave is still open reads *"waiting on Ali (the owner of W1.1.1 · Wire the
 * routes)"*, each holder named once, and ` +N` for N other agents. The commit re-aimed seven files
 * by cause and added no test that names a holder, so the arm is measured in four stretches, each
 * from the reader that says it. The first two are in
 * `a-giver-says-who-holds-the-work-the-window-draws.render.test.ts`; the last two are here:
 *
 *  - **the pure derivation** (§1, §3, §4): the one state's ladder and its words, `facetsOfState`
 *    over it, and the host's verdict deciding which wait a window draws (`theWaitIn`). Nothing is
 *    mounted and nothing runs;
 *  - **the window's surfaces** (§5, §6): the rail row, the pane's header and plate and the agent
 *    card, in server-rendered markup, each fed the host's names;
 *  - **the host** (§8 to §15): a real `RuntimeHost` over a real SQLite ledger and a provider double,
 *    reading who holds the work at every door, naming each holder once, moving the pushed word when
 *    the fact moves (a give, a reply, a take-back, a close, a retitle, a rename, a replacement),
 *    keeping a torn row of a helper's ledger off the giver's own record, and stopping a giver that
 *    only waits.
 *
 * ## ⚠️ How the host half asserts a pushed word
 *
 * A card is derived fresh at every read, so it says the right word even when the kept read the
 * flush works from went stale. Every assertion on a PUSHED word therefore reads `pushed` and nothing
 * else: no card and no list read stands between a mark and the word it is checked for (a list read
 * also resets what each window was last told). The pushed word is compared with a card only after
 * it has been collected.
 *
 * ## ⚠️ Why the expected words are literals
 *
 * `ADA`, `ALI` and `AMARA` are spelled out in `helpers/the-holders-a-giver-names.ts` and never
 * computed by the code under test, so a
 * rename of the naming function cannot move the expectation with it. Each absence below sits beside
 * a presence read from the same reader one fact over, because SSR renders text and no layout and a
 * `not.toContain` also passes against a component that drew nothing.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

const settle = (): Promise<void> => settleFixtureTurns(2, 30)

// ─── §8 to §14 · the host ────────────────────────────────────────────────────────────────────────

/**
 * A start the test can hold at the provider: `held` is awaited by every `resume`, and `release`
 * lets the held ones go — which the teardown calls too, so a case that failed with a start still
 * held cannot leave the host waiting for it.
 */
type StartGate = ResumeGate & { release: () => void }

describe('D-036 · the host says who holds the work a conversation gave out', () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let hosts: RuntimeHost[]
  let handles: FakeSessionHandle[]
  let issued: FakeProviderSessions
  let startGate: StartGate
  let counter: number
  let clock: number
  let window: RecordingSink
  /** Every message the host pushed on `runtime:states`, in order. */
  let pushed: RuntimeStatesMessage[]
  const tick = (): number => clock++

  const buildHost = (): RuntimeHost => {
    const built = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      resourcesRoot: () => resourcesRoot(userData),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, handles, issued, startGate),
      prepareProviderHome: syntheticProviderHome(() => userData),
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      interruptWaitMs: 40,
      readProviderConfig: fixtureProviderConfig,
      // ⚑ **The dep that makes the host derive and push at all** — what main hands every window.
      statesMoved: (message) => {
        pushed.push(message)
      },
    })
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-holders-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-holders-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 9_000_000
    store = createSessionStore(db, tick)
    counter = 0
    hosts = []
    handles = []
    pushed = []
    startGate = { ...anOpenGate(), release: () => undefined }
    issued = new FakeProviderSessions()
    host = buildHost()
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    startGate.release()
    for (const built of hosts) await built.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  const personOpens = async (
    profileId: string,
    approvalMode: ApprovalMode = 'auto',
  ): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode, cwd: root },
      window,
    )
    return sessionId
  }

  const callOn = async (
    toolset: AgentToolset,
    name: ToolName,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => (await fullCall(toolset, name, args)).structured

  const ledger = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)
  const turnsIn = (sessionId: string): number =>
    ledger(sessionId).filter((event) => event.type === 'turn').length

  /** Every entry pushed for one conversation, in order. */
  const saidOf = (id: string): { conversation: string; state: AgentState }[] =>
    pushed.flatMap((message) => message.moved).filter((one) => one.conversation === id)
  const lastSaid = (id: string): AgentState | undefined => saidOf(id).at(-1)?.state

  /** The card the app itself reads, through the clause no grant narrows. */
  const cardOf = (id: string) => host.agentCard(id, THE_APP_ITSELF, id)
  const stateOf = (id: string): AgentState | undefined => cardOf(id)?.state

  /** A list read, as the window makes it — it resets what was last said of every row it names. */
  const listed = (id: string): ResumableSessionInfo | UnresumableSessionInfo | undefined =>
    [...host.resumableSessions(), ...host.unresumableSessions()].find((row) => row.sessionId === id)

  /** The holder of the one piece a conversation was given, named by the app. */
  const givenW11 = async (tools: AgentToolset) => {
    await callOn(tools, 'create_agent', { profile_slug: 'worker' })
    return callOn(tools, 'give_work', {
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'worker',
      to: 'new',
      conversation_title: 'Build the pages',
      title: 'Build the pages',
      brief: 'build the pages',
    })
  }

  /**
   * ⚑ **One family, nothing parked**: BroBot (a person's, the root `W1`) gives `W1.1` to Ada, and
   * Ada gives `W1.1.1` to Ali. Both children run in `auto` mode, so each brief is a turn that ends,
   * and each giver is then handed a stall notice for the piece that ended its turn with work open.
   * The reading waits for that to settle, so nothing is mid-turn when a case asks.
   */
  const aFamily = async (): Promise<{
    brobot: string
    brobotTools: AgentToolset
    ada: string
    adaTools: AgentToolset
    ali: string
  }> => {
    const brobot = await personOpens(DEFAULT_PROFILE_ID)
    const brobotTools = agentToolsFor(host, brobot)
    const givenAda = await givenW11(brobotTools)
    expect(givenAda, JSON.stringify(givenAda)).toMatchObject({ outcome: 'ok', label: 'W1.1' })
    const ada = givenAda.agent as string
    await waitFor(() => turnsIn(ada) >= 1, 'Ada’s first turn')
    const adaTools = agentToolsFor(host, ada)
    await callOn(adaTools, 'create_agent', { profile_slug: 'tester' })
    const givenAli = await callOn(adaTools, 'give_work', {
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'tester',
      to: 'new',
      conversation_title: 'Wire the routes',
      title: 'Wire the routes',
      brief: 'wire the routes',
    })
    expect(givenAli, JSON.stringify(givenAli)).toMatchObject({ outcome: 'ok', label: 'W1.1.1' })
    const ali = givenAli.agent as string
    await waitFor(() => turnsIn(ali) >= 1, 'Ali’s first turn')
    // ⚠️ The premises, read off the store and not off the subject.
    expect(store.parentOf(ada)).toBe(brobot)
    expect(store.parentOf(ali)).toBe(ada)
    return { brobot, brobotTools, ada, adaTools, ali }
  }

  /** Ali holds the one piece he was given and gave nobody any: the control for every door below. */
  const aliHoldsOneAndGaveNothing = (ali: string): void => {
    expect(store.piecesOwnedBy(ali).map((one) => one.label)).toEqual(['W1.1.1'])
    expect(store.piecesGivenBy(ali)).toEqual([])
  }

  it('🔴 §8 · every door says who holds the work, at any depth: card, get_agent_status, list_agents, list_tasks, interrupt_agent and the window’s reading', async () => {
    const { brobot, brobotTools, ada, adaTools, ali } = await aFamily()
    // ⚑ The stall notices give each giver a turn: wait until all three have said their last word.
    await waitFor(
      () =>
        stateOf(brobot)?.is === 'waiting-on-a-worker' &&
        stateOf(ada)?.is === 'waiting-on-a-worker' &&
        stateOf(ali)?.is === 'idle',
      'the three conversations to settle',
    )
    await settle()

    // The card, a giver at the root and a giver at depth two.
    expect(stateOf(brobot)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ADA],
      since: expect.any(Number),
    })
    expect(stateOf(ada)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ALI],
      since: expect.any(Number),
    })
    // ⛔ THE PAIR — Ali holds a piece and gave nothing: idle, so the doors above are not saying
    // *waiting* of everyone.
    aliHoldsOneAndGaveNothing(ali)
    expect(stateOf(ali)).toEqual({ is: 'idle' })

    // A caller that is neither giver nor holder, for the doors that name another conversation.
    const observer = await personOpens('reviewer')
    const observerTools = agentToolsFor(host, observer)

    const status = await fullCall(observerTools, 'get_agent_status', { agent: brobot })
    expect(status.structured, status.text).toMatchObject({ outcome: 'ok' })
    expect((status.structured.agent as { state: string }).state).toBe(WAITING_ON_ADA)
    expect(status.text).toContain(WAITING_ON_ADA)

    const agents = await callOn(observerTools, 'list_agents', {})
    const rows = agents.agents as { agent: string; state: string }[]
    expect(rows.find((one) => one.agent === ada)?.state).toBe(WAITING_ON_ALI)
    expect(rows.find((one) => one.agent === ali)?.state).toBe('idle')

    // list_tasks says what each piece's holder is doing, in the same words.
    const brobotsTasks = await callOn(brobotTools, 'list_tasks', {})
    const brobotGave = brobotsTasks.you_gave as { label: string; given_to_is: string }[]
    expect(brobotGave.find((one) => one.label === 'W1.1')?.given_to_is).toBe(WAITING_ON_ALI)
    const adasTasks = await callOn(adaTools, 'list_tasks', {})
    const adaGave = adasTasks.you_gave as { label: string; given_to_is: string }[]
    expect(adaGave.find((one) => one.label === 'W1.1.1')?.given_to_is).toBe('idle')

    // interrupt_agent, with no turn running in Ada, answers the state it is in.
    const interrupted = await callOn(brobotTools, 'interrupt_agent', {
      agent: 'W1.1',
      reason: 'nothing to stop',
    })
    expect(interrupted, JSON.stringify(interrupted)).toMatchObject({
      outcome: 'ok',
      agent: ada,
      asked: false,
      state: WAITING_ON_ALI,
    })

    // The reading the window draws its plates from carries the names, and the verdict.
    const reading = host.whatEachConversationIsWaitingOn()
    const brobotsRow = reading.conversations.find((one) => one.conversation === brobot)
    const adasRow = reading.conversations.find((one) => one.conversation === ada)
    const alisRow = reading.conversations.find((one) => one.conversation === ali)
    expect(brobotsRow).toMatchObject({
      waiting: 'waiting-on-a-worker',
      needsYou: false,
      waitingOnTheWorkOf: [ADA],
    })
    // ⚑ F131 · Ali's turn ended with W1.1.1 open and nothing is on its way to it, so the window's
    // reading says that piece stopped, and Ada waits on nobody for it; the agents' doors above
    // still name Ali.
    expect(adasRow).toMatchObject({
      waitingOnTheWorkOf: [],
      stoppedWork: [{ label: 'W1.1.1', holderConversation: ali }],
    })
    expect(alisRow?.waitingOnTheWorkOf).toEqual([])
  })

  it('🔴 §9 · each holder is named once, the oldest give first, and " +N" counts the other agents', async () => {
    // ⚑ A parent in `ask` mode, so the first helper stays parked on its card and a second give to
    // it is admitted held, as `a-label-names-the-conversation-that-owns-the-piece-and-no-more` does.
    const parent = await personOpens(DEFAULT_PROFILE_ID, 'ask')
    const parentTools = agentToolsFor(host, parent)
    const first = await givePagesToNewWorker(
      parentTools,
      'Build the world clock page',
      'build the world clock page',
    )
    const ada = first.agent as string
    await waitFor(
      () => ledger(ada).some((event) => event.type === 'permission_request'),
      'the card Ada’s brief raised',
    )
    const second = await callOn(
      parentTools,
      'give_work',
      addressedGive(first.label, 'worker', 'Test the clock page', 'test the clock page'),
    )
    expect(second, JSON.stringify(second)).toMatchObject({
      outcome: 'ok',
      agent: ada,
      label: 'W1.2',
    })
    const wordsOfParent = async (): Promise<string> => {
      const said = await fullCall(parentTools, 'get_agent_status', { agent: parent })
      expect(said.structured, said.text).toMatchObject({ outcome: 'ok' })
      return (said.structured.agent as { state: string }).state
    }

    // Ada alone, holding two open pieces: one name, no suffix — ⚑ F033 · named by the oldest open
    // piece she holds from this parent, the work it waits on, and with no count of the other.
    expect(store.openPiecesOf(ada).map((one) => one.label)).toEqual(['W1.1', 'W1.2'])
    const ADA_BY_HER_OLDEST = 'Ada (the owner of W1.1 · Build the world clock page)'
    expect(stateOf(parent)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ADA_BY_HER_OLDEST],
      since: expect.any(Number),
    })
    expect(await wordsOfParent()).toBe(`waiting on ${ADA_BY_HER_OLDEST}`)

    // A third give, to a second agent: now two holders, Ada first (the oldest give), once.
    await callOn(parentTools, 'create_agent', { profile_slug: 'tester' })
    const third = await callOn(parentTools, 'give_work', {
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'tester',
      to: 'new',
      conversation_title: 'Review the clock page',
      title: 'Review the clock page',
      brief: 'review the clock page',
    })
    expect(third, JSON.stringify(third)).toMatchObject({ outcome: 'ok', label: 'W1.3' })
    const ALI_BY_HIS_PIECE = 'Ali (the owner of W1.3 · Review the clock page)'
    expect(stateOf(parent)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ADA_BY_HER_OLDEST, ALI_BY_HIS_PIECE],
      since: expect.any(Number),
    })
    expect(await wordsOfParent()).toBe(`waiting on ${ADA_BY_HER_OLDEST} +1`)
    const row = host
      .whatEachConversationIsWaitingOn()
      .conversations.find((one) => one.conversation === parent)
    expect(row?.waitingOnTheWorkOf).toEqual([ADA_BY_HER_OLDEST, ALI_BY_HIS_PIECE])
  })

  /** BroBot gives `W1.1` to Ada; the stall notice is handed back and BroBot's word has settled. */
  const aGiverWaitingOnAHelper = (): Promise<{
    brobot: string
    brobotTools: AgentToolset
    ada: string
    adaTools: AgentToolset
  }> => aGiverWaitingOnItsHelper({ host, personOpens, settle, turnsIn, lastSaid }, givenW11, ADA)

  it('🔴 §10 · a give moves the giver’s pushed word to waiting on its helper, and the helper’s reply moves it back', async () => {
    const brobot = await personOpens(DEFAULT_PROFILE_ID)
    await settle()
    // ⛔ THE FIRST PUSH — before the give, the same conversation was said idle: the word moves both
    // ways, so a flush that never ran is not what passed below.
    expect(lastSaid(brobot)).toEqual({ is: 'idle' })

    const brobotTools = agentToolsFor(host, brobot)
    const given = await givenW11(brobotTools)
    expect(given, JSON.stringify(given)).toMatchObject({ outcome: 'ok', label: 'W1.1' })
    const ada = given.agent as string
    await waitFor(
      () => lastSaid(brobot)?.is === 'waiting-on-a-worker' && turnsIn(brobot) >= 1,
      'the give to be pushed as waiting on the helper',
    )
    await settle()
    expect(lastSaid(brobot)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ADA],
      since: expect.any(Number),
    })
    // One derivation: the card, read only now that the pushed word is collected, says the same.
    expect(stateOf(brobot)).toEqual(lastSaid(brobot))

    // The reply: the helper's own tool, and the word goes back.
    const before = saidOf(brobot).length
    const replied = await callOn(agentToolsFor(host, ada), 'reply_to_parent', {
      piece: 'W1.1',
      outcome: 'done',
      summary: 'the pages are built',
    })
    expect(replied, JSON.stringify(replied)).toMatchObject({ outcome: 'ok' })
    await waitFor(
      () =>
        saidOf(brobot)
          .slice(before)
          .some((one) => one.state.is === 'idle'),
      'the reply to be pushed as idle',
    )
    await settle()
    expect(lastSaid(brobot)).toEqual({ is: 'idle' })
  })

  it.each([
    ['a take-back', 'withdraw_task', { piece: 'W1.1' }],
    ['a close', 'update_work', { piece: 'W1.1', close: true }],
  ] as const)(
    '🔴 §11 · the wait ends when the work does, however it ends: %s pushes the giver back to idle',
    async (_how, tool, args) => {
      const { brobot, brobotTools } = await aGiverWaitingOnAHelper()
      // The premise, read before the call: the same conversation, one fact over.
      expect(lastSaid(brobot)?.is).toBe('waiting-on-a-worker')
      const before = saidOf(brobot).length

      const ended = await callOn(brobotTools, tool, args)
      expect(ended, JSON.stringify(ended)).toMatchObject({ outcome: 'ok' })
      await waitFor(
        () =>
          saidOf(brobot)
            .slice(before)
            .some((one) => one.state.is === 'idle'),
        'the end of the work to be pushed as idle',
      )
      await settle()
      expect(lastSaid(brobot)).toEqual({ is: 'idle' })
    },
  )

  it('🔴 §12 · a helper’s new title, and a rename of its agent, push the giver’s word with the new name', async () => {
    const { brobot, brobotTools } = await aGiverWaitingOnAHelper()
    // ⚑ The old name was said, so the change below is a change.
    expect(lastSaid(brobot)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ADA],
      since: expect.any(Number),
    })

    // (a) The giver's own title for the piece.
    const retitled = await callOn(brobotTools, 'update_work', {
      piece: 'W1.1',
      title: 'Build the whole site',
    })
    expect(retitled, JSON.stringify(retitled)).toMatchObject({ outcome: 'ok' })
    await waitFor(
      () =>
        JSON.stringify({ ...lastSaid(brobot), since: undefined }) ===
        JSON.stringify({
          is: 'waiting-on-a-worker',
          on: ['Ada (the owner of W1.1 · Build the whole site)'],
        }),
      'the new title to be pushed',
    )

    // (b) A person renames the agent.
    expect(await host.setAgentDisplayName('worker', 'Hedda')).not.toBeNull()
    await waitFor(
      () =>
        JSON.stringify({ ...lastSaid(brobot), since: undefined }) ===
        JSON.stringify({
          is: 'waiting-on-a-worker',
          on: ['Hedda (the owner of W1.1 · Build the whole site)'],
        }),
      'the new name to be pushed',
    )
  })

  const aParentWithAParkedWorker = async () => {
    const parent = await personOpens(DEFAULT_PROFILE_ID, 'ask')
    const given = await givenW11(agentToolsFor(host, parent))
    expect(given, JSON.stringify(given)).toMatchObject({ outcome: 'ok', label: 'W1.1' })
    const ada = given.agent as string
    await waitFor(
      () => ledger(ada).some((event) => event.type === 'permission_request'),
      'the card Ada’s brief raised',
    )
    return { parent, ada }
  }

  it('🔴 §13 · a stand-in counts what the conversation it replaced gave, and the replaced one counts nothing', async () => {
    // ⚑ A parent in `ask` mode, its helper parked on a card, so the piece stays open throughout.
    const { parent, ada } = await aParentWithAParkedWorker()
    // The premises: before the replacement the parent said it waited on Ada, and her piece is open,
    // so neither word below is idle for want of work.
    expect(stateOf(parent)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ADA],
      since: expect.any(Number),
    })
    expect(store.piecesGivenBy(parent).map((one) => one.label)).toEqual(['W1.1'])
    // ⚑ …since the give itself.
    expect(stateOf(parent)).toMatchObject({ since: store.piecesGivenBy(parent)[0]?.givenAt })
    expect(store.piecesGivenBy(parent)[0]?.state).not.toBe('answered')

    await host.closeAll()
    const standIn = seedHistoricalSuccessor(store, parent, `sess_${++counter}`, tick(), {
      sessions: issued,
      home: syntheticProviderHome(() => userData)('claude', DEFAULT_PROFILE_ID),
    })
    store.setModel(standIn, 'fake-claude-a', 'claude:sign-in')
    // Give the stand-in an auto mode so recovered notices do not park it on its own cards.
    store.setApprovalMode(standIn, 'auto')
    host = buildHost()
    await host.resumeSession(ada, window)
    startGate.held = new Promise<void>((resolve) => {
      startGate.release = resolve
    })
    const entered = startGate.entered
    const reopening = host.reopenForAPerson(parent, window, null)
    await waitFor(
      () => startGate.entered === entered + 1,
      'the historical stand-in to reach the provider',
    )
    await settle()
    expect(saidOf(standIn).map((one) => one.state.is)).toEqual(['active'])
    startGate.release()
    const { sessionId: next } = await reopening
    startGate.held = null
    // The premise: a new conversation stands in the parent's place.
    expect(next).toBe(standIn)
    expect(next).not.toBe(parent)
    expect(ledger(parent).some((event) => event.type === 'replaced_by')).toBe(true)

    const cardsBefore = ledger(ada).filter((event) => event.type === 'permission_request').length
    expect(
      await callOn(agentToolsFor(host, next), 'message_agent', {
        agent: ada,
        kind: 'follow-up',
        piece: 'W1.1',
        text: 'Continue the same task.',
      }),
    ).toMatchObject({ outcome: 'ok' })
    await waitFor(
      () => ledger(ada).filter((event) => event.type === 'permission_request').length > cardsBefore,
      'the helper to drive the original task again',
    )
    // The stand-in counts what the conversation it replaced gave.
    await waitFor(
      () => lastSaid(next)?.is === 'waiting-on-a-worker',
      'the stand-in to be pushed as waiting on the helper',
    )
    await settle()
    expect(lastSaid(next)).toEqual({
      is: 'waiting-on-a-worker',
      on: [ADA],
      since: expect.any(Number),
    })

    // The replaced one counts nothing: it is listed, and it is idle.
    const old = listed(parent)
    expect(old, 'the replaced conversation is listed').not.toBeUndefined()
    expect(old?.state).toEqual({ is: 'idle' })
  })

  it('🔴 §14 · a torn row in a helper’s ledger is the helper’s own record’s: the giver’s card says the work and counts nothing', async () => {
    const { parent, ada } = await aParentWithAParkedWorker()

    // ⛔ The hazard is put where the fold walks: a row of a type the piece reads, whose payload is
    // not the shape it says it is. Its ordinal is far above Ada's own, so her next rows do not meet it.
    const top = (
      db.prepare('SELECT max(ordinal) AS top FROM events WHERE session_id = ?').get(ada) as {
        top: number
      }
    ).top
    db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, (SELECT coalesce(max(generation), 0) FROM events WHERE session_id = ?), ?, 'user_turn', ?, ?)`,
    ).run('evt_unreadable', ada, ada, top + 1000, '{not json at all', clock)

    // The store warns of every torn row it skips; the warnings are read, not printed.
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // ⚑ THE PAIR — the torn row is counted where it lives, on the helper's own record.
      expect(cardOf(ada)?.rowsUnread).toBeGreaterThan(0)
      expect(warned.mock.calls.some(([said]) => String(said).includes('could not be read'))).toBe(
        true,
      )

      // The giver's card still says who holds the work, and counts nothing against its own record.
      const card = cardOf(parent)
      expect(card?.state).toEqual({
        is: 'waiting-on-a-worker',
        on: [ADA],
        since: expect.any(Number),
      })
      expect(card?.rowsUnread).toBe(0)
      expect(card?.ledgersSkipped ?? 0).toBe(0)
    } finally {
      warned.mockRestore()
    }
  })
})

// ─── §15 · a giver that only waits is counted and stopped like an idle one ───────────────────────

/** A delay no other timer in the host uses, and no test waits out. */
const IDLE = 7_654_321

/** One countdown the host armed: the timer it got back and the callback it armed it with. */
interface Countdown {
  readonly timer: ReturnType<typeof setTimeout>
  readonly fn: () => void
}

describe('D-018 · D-036 · a giver waiting on its helpers is counted and stopped like an idle one, and still says so', () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let hosts: RuntimeHost[]
  let handles: FakeSessionHandle[]
  let handed: AgentToolset[]
  let issued: FakeProviderSessions
  let counter: number
  let clock: number
  let window: RecordingSink
  let pushed: RuntimeStatesMessage[]
  let fired: Set<ReturnType<typeof setTimeout>>
  let setTimeoutSpy: MockInstance<typeof setTimeout>
  let clearTimeoutSpy: MockInstance<typeof clearTimeout>
  const tick = (): number => clock++

  /** The provider double: collects every handle it issues and the toolset each launch was handed. */
  class HandingDouble extends FakeRuntime {
    constructor(provider: Provider, sessions: FakeProviderSessions) {
      super(provider, { sessions })
    }
    override async start(options: StartOptions): Promise<FakeSessionHandle> {
      const handle = await super.start(options)
      handles.push(handle)
      if (options.agentTools) handed.push(options.agentTools)
      return handle
    }
    override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
      const handle = await super.resume(ref, options)
      handles.push(handle)
      if (options.agentTools) handed.push(options.agentTools)
      return handle
    }
  }

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-holders-stop-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-holders-stop-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 9_000_000
    store = createSessionStore(db, tick)
    counter = 0
    hosts = []
    handles = []
    handed = []
    pushed = []
    fired = new Set()
    issued = new FakeProviderSessions()
    // Call-through: the host still gets real timers, the test gets to read what it armed.
    setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      resourcesRoot: () => resourcesRoot(userData),
      createRuntime: (provider: Provider) => new HandingDouble(provider, issued),
      prepareProviderHome: syntheticProviderHome(() => userData),
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      interruptWaitMs: 40,
      readProviderConfig: fixtureProviderConfig,
      statesMoved: (message) => {
        pushed.push(message)
      },
      idleStopAfterMs: IDLE,
    })
    hosts.push(host)
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    for (const built of hosts) await built.closeAll()
    for (const { timer } of armedAt(IDLE)) clearTimeout(timer)
    vi.restoreAllMocks()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  /** Every `setTimeout` the host (or anything else) armed with exactly this delay, in order. */
  const armedAt = (ms: number): Countdown[] =>
    setTimeoutSpy.mock.calls.flatMap((call, index) =>
      call[1] === ms
        ? [
            {
              timer: setTimeoutSpy.mock.results[index]?.value as ReturnType<typeof setTimeout>,
              fn: call[0] as () => void,
            },
          ]
        : [],
    )
  const cleared = (): Set<unknown> => new Set(clearTimeoutSpy.mock.calls.map(([timer]) => timer))
  /** The countdowns the host really holds: neither cleared by a mark nor run out. */
  const live = (): Countdown[] =>
    armedAt(IDLE).filter(({ timer }) => !cleared().has(timer) && !fired.has(timer))
  const theOneLive = (): Countdown => {
    const now = live()
    expect(now, 'exactly one countdown is live').toHaveLength(1)
    const [only] = now
    if (only === undefined) throw new Error('unreachable')
    return only
  }
  /** Run a countdown out by hand, as the timer would after its delay. */
  const fire = async (countdown: Countdown): Promise<void> => {
    fired.add(countdown.timer)
    countdown.fn()
    await settle()
  }

  const saidOf = (id: string): AgentState[] =>
    pushed
      .flatMap((message) => message.moved)
      .filter((one) => one.conversation === id)
      .map((one) => one.state)
  const lastSaid = (id: string): AgentState | undefined => saidOf(id).at(-1)

  const listed = (id: string): ResumableSessionInfo | UnresumableSessionInfo | undefined =>
    [...host.resumableSessions(), ...host.unresumableSessions()].find((row) => row.sessionId === id)
  const runningOf = (id: string): string | undefined => listed(id)?.running

  /** The provider double of a conversation, found by the ref its row carries. */
  const doubleOf = (id: string): FakeSessionHandle => {
    const row = listed(id)
    if (row === undefined || !('ref' in row)) throw new Error(`${id} is not a listed resumable row`)
    const found = handles.find((handle) => handle.ref.sessionId === row.ref.sessionId)
    if (found === undefined) throw new Error(`no provider double carries ${id}'s ref`)
    return found
  }

  const opens = async (profileId: string): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode: 'ask', cwd: root },
      window,
    )
    return sessionId
  }

  it('🔴 §15 · the pm that gave its work to two parked workers holds the one countdown, is stopped by it, and still says it waits', async () => {
    for (const slug of ['worker-a', 'worker-b']) {
      const id = await opens(slug)
      await host.close(id, window)
    }
    const pm = await opens('pm')
    const pmTools = handed.at(-1)
    if (pmTools === undefined) throw new Error('no toolset was handed to the pm')
    const give = async (slug: string, brief: string): Promise<string> => {
      const made = await callOn(pmTools, 'give_work', newConversationGive(slug, brief, brief))
      expect(made.outcome, JSON.stringify(made)).toBe('ok')
      return made.agent as string
    }
    const workerA = await give('worker-a', 'the first piece')
    const workerB = await give('worker-b', 'the second piece')

    // Each worker's brief parks on its card in `ask` mode: a person owes a decision, so the worker
    // is *needs you*, and parked on its card it is not counted. The pm only waits on them.
    for (const worker of [workerA, workerB]) {
      await waitFor(
        () => lastSaid(worker)?.is === 'needs-you',
        `${worker} to be pushed as needs-you`,
      )
    }
    await waitFor(() => lastSaid(pm)?.is === 'waiting-on-a-worker', 'the pm to say it waits')
    await settle()
    expect(lastSaid(pm)?.is).toBe('waiting-on-a-worker')

    // ⚑ THE PAIR — exactly one countdown is live and it is the pm's: the workers hold none. Both
    // pieces are open, and the pm and both workers run, so the stop below is a stop of the pm alone.
    const countdown = theOneLive()
    expect(store.piecesGivenBy(pm).filter((one) => one.state === 'working')).toHaveLength(2)
    expect(runningOf(pm)).toBe('in-a-window')
    for (const worker of [workerA, workerB]) expect(runningOf(worker)).toBe('unwatched')

    await fire(countdown)
    await waitFor(() => runningOf(pm) === 'not-running', 'the pm to be stopped')

    // A stop changes nothing about a piece, and the stopped pm still says what it waits on.
    expect(listed(pm)?.state.is).toBe('waiting-on-a-worker')
    const stillOpen = store.piecesGivenBy(pm)
    expect(stillOpen).toHaveLength(2)
    expect(stillOpen.every((one: PieceRow) => one.state !== 'answered')).toBe(true)
    // The workers it waits on were not ended by its stop.
    for (const worker of [workerA, workerB]) {
      expect(runningOf(worker)).toBe('unwatched')
      expect(doubleOf(worker).status()).not.toBe('ended')
    }
  })
})
