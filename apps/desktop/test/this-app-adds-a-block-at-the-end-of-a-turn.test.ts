import { footerCandidateReads } from './helpers/snapshot-window-reads'
import type { TurnBlockFacts, PreparedTurnBlock } from '../src/main/runtime/work-reads'
import { giveOpenWorkerTask } from './lib/give-fixture'
import { GIVEN_WORK_FOOTER } from './lib/given-work-footer'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { readBuiltInSkills, prepareBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'
import { BUILT_IN_SKILL_NAMES } from '../src/shared/built-in-skills'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { AgentToolset, ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { giverStallReceipts, RuntimeHost } from './helpers/giver-notice-host'
import type { RuntimeEventSink, TestHostDeps } from './helpers/giver-notice-host'
import { readSessionInstructions } from '../src/main/runtime/instructions'
import { thisConversationSpans } from '../src/main/runtime/factory-text'
import type { TextPackRead } from '../src/main/skills/text-pack'
import { PERSON_LAST_WROTE_WITHIN_TURNS } from '../src/main/db/session-store'
import { THE_APP_ITSELF } from './helpers/giver-notice-host'
import {
  howLongAgo,
  OPEN_QUESTIONS_NAMED,
  THE_BLOCK_BEGINS,
  whatThisAppAddsToATurn,
} from '../src/main/runtime/what-this-app-adds-to-a-turn'
import { whatThisAppAdded, withoutWhatThisAppAdds } from './lib/what-this-app-adds'
import {
  EMPTY_TURN_BLOCK,
  turnBlockChanges,
  type TurnBlockSnapshot,
} from '../src/main/runtime/turn-block-changes'
import { TURN_BLOCK_WORDS } from '../src/main/runtime/what-this-app-adds-to-a-turn'
import {
  RecordingSink,
  syntheticProviderHome,
  neutralHostDeps,
  fixtureLaunches,
} from './lib/host-fixture'
import { callOn } from './helpers/call-tool'
import { waitFor } from './helpers/test-timing'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const shipped = readBuiltInSkills(
  join(import.meta.dirname, '../resources/built-in-skills'),
).catalogue

/**
 * Every turn this app hands an agent ends with a block of the app's own words: the time; on a turn
 * the app started, when the person last wrote; and the agent's open questions to the person and
 * who waits on it, the same for the same ledger however much of it a store keeps.
 *
 * A real host, a real SQLite ledger and the real rails; the only double is the provider. In `ask`
 * mode each of the double's turns waits on a card, and ends when the card is answered.
 */
describe('this app adds a block at the end of what a turn hands its agent', () => {
  class ToolWatchingRuntime extends FakeRuntime {
    constructor(
      provider: Provider,
      private readonly handed: AgentToolset[],
      sessions: FakeProviderSessions,
    ) {
      super(provider, { sessions })
    }
    override async start(options: StartOptions): ReturnType<FakeRuntime['start']> {
      launchContexts.push({ kind: 'start', context: options.builtInSkills })
      const handle = await super.start(options)
      if (options.agentTools) this.handed.push(options.agentTools)
      started.push(handle)
      await heldProviderReturn(handle, 'start')
      return handle
    }
    override async resume(
      ref: SessionRef,
      options: ResumeOptions,
    ): ReturnType<FakeRuntime['resume']> {
      launchContexts.push({ kind: 'resume', context: options.builtInSkills })
      const handle = await super.resume(ref, options)
      if (options.agentTools) this.handed.push(options.agentTools)
      await heldProviderReturn(handle, 'resume')
      return handle
    }
  }

  let heldReturn: {
    opening: 'start' | 'resume'
    handle: FakeSessionHandle | null
    waiting: Promise<void>
    release: () => void
    closed: boolean
  } | null
  const heldProviderReturn = async (handle: FakeSessionHandle, opening: 'start' | 'resume') => {
    const held = heldReturn
    if (!held || held.opening !== opening) return
    held.handle = handle
    const close = handle.close.bind(handle)
    handle.close = async () => {
      held.closed = true
      await close()
    }
    await held.waiting
  }

  let launchContexts: { kind: 'start' | 'resume'; context: StartOptions['builtInSkills'] }[]
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let hosts: RuntimeHost[]
  let handed: AgentToolset[]
  /** Every handle a start issued, in order: a give's helper is the newest. */
  let started: FakeSessionHandle[]
  let issued: FakeProviderSessions
  let counter: number
  let clock: number
  /** How far the clock moves at each read: one millisecond, none, or back. */
  let step: number
  let window: RecordingSink
  const tick = (): number => {
    const at = clock
    clock += step
    return at
  }

  /** The text pack each launch handed its skills, in launch order. */
  let packsGivenToSkills: unknown[] = []

  const buildHost = (withSkills = false, extra: Partial<TestHostDeps> = {}): RuntimeHost => {
    const built = new RuntimeHost({
      store,
      ...footerCandidateReads(store, db),
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new ToolWatchingRuntime(provider, handed, issued),
      prepareProviderHome: syntheticProviderHome(() => userData),
      ...(withSkills
        ? {
            prepareBuiltInSkills: async (input: {
              provider: Provider
              isCurrent: () => boolean
              pack?: TextPackRead
            }) => {
              packsGivenToSkills.push(input.pack)
              const selected = shipped.skills
              return {
                context: {
                  root: `/fictional/skills/${input.provider}`,
                  skills: selected.map((skill) => ({
                    name: input.provider === 'claude' ? `brobot:${skill.name}` : skill.name,
                    description: skill.description,
                    path: `/fictional/skills/${input.provider}/${skill.name}/SKILL.md`,
                  })),
                },
                version: shipped.version,
                isCurrent: input.isCurrent,
              }
            },
          }
        : {}),
      ...fixtureLaunches(() => userData),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      ...extra,
    })
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    heldReturn = null
    launchContexts = []
    userData = mkdtempSync(join(tmpdir(), 'brobot2-stop-questions-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-stop-questions-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 9_000_000
    step = 1
    store = createSessionStore(db, tick)
    counter = 0
    hosts = []
    handed = []
    started = []
    issued = new FakeProviderSessions()
    packsGivenToSkills = []
    host = buildHost()
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    heldReturn?.release()
    for (const built of hosts) await built.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  const personOpens = async (
    profileId: string,
    provider: Provider = 'claude',
    approvalMode: 'ask' | 'auto' = 'ask',
  ): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider, profileId, approvalMode, cwd: root, model: `fake-${provider}-a` },
      window,
    )
    return sessionId
  }

  const theToolsetJustHandedOut = (): AgentToolset => {
    const last = handed.at(-1)
    if (last === undefined) throw new Error('no toolset was handed to that launch')
    return last
  }

  const ledger = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)

  /**
   * ⚑ **The chain `HO-088` §1 watched**: a PM in a window, a worker it gave one piece of work.
   *
   * ⛔ It is the shape every assertion here needs: a conversation with a parent, holding work it
   * can ask about. No grant is set for the give (D-014: any agent may give work to any agent).
   * ⚑ **D-016 · the give starts the worker, and its brief is the worker's first turn** — in the
   * PM's `ask` that turn parks on a permission card.
   */
  const aWorkerHoldingWork = (
    provider: Provider = 'claude',
    approvalMode: 'ask' | 'auto' = 'ask',
  ) =>
    giveOpenWorkerTask(
      store,
      (profile) => personOpens(profile, provider, approvalMode),
      theToolsetJustHandedOut,
      (seeded) => host.close(seeded, window),
      'the work this dispatch is about',
      'gather the requirements',
      (profile) => personOpens(profile, provider),
    )

  const QUESTION_ONE = 'did the rest of the Mac freeze at about 17:05?'
  const QUESTION_TWO = 'which port does the other one use?'
  /** One marker after the dash, whoever started the turn and whichever provider runs it. */
  const THE_MARKER = 'This app adds what follows; the message above comes first.'

  /** The words each turn handed its provider, as the double says them back. */
  const handedOver = (id: string): string[] =>
    ledger(id).flatMap((event) =>
      event.type === 'assistant_message' && event.text.startsWith('echo: ') ? [event.text] : [],
    )
  const turnsEnded = (id: string): number =>
    ledger(id).filter((event) => event.type === 'turn').length
  const theCardItWaitsOn = (id: string): string => {
    const card = ledger(id)
      .filter((event) => event.type === 'permission_request')
      .at(-1)
    if (card === undefined || card.type !== 'permission_request') throw new Error('no card')
    return card.id
  }
  const asks = async (
    tools: AgentToolset,
    piece: string,
    question: string,
    who: 'a-person' | 'the-parent' = 'a-person',
  ): Promise<string> => {
    const asked = await callOn(tools, 'ask_question', { piece, question, who_answers: who })
    expect(asked.outcome, JSON.stringify(asked)).toBe('ok')
    return asked.question as string
  }
  /** The turn that runs ends, as its card is answered. */
  const itsTurnEnds = async (id: string, surface: RecordingSink): Promise<void> => {
    const before = turnsEnded(id)
    await host.respondPermission(id, theCardItWaitsOn(id), { outcome: 'allow' }, surface)
    await waitFor(() => turnsEnded(id) === before + 1, 'its turn to end')
  }
  const finishAskAndItsReminder = async (
    answerer: string,
    question: string,
    surface: RecordingSink,
  ): Promise<void> => {
    const originalCard = theCardItWaitsOn(answerer)
    await itsTurnEnds(answerer, surface)
    await waitFor(
      () =>
        handedOver(answerer).some((words) =>
          words.includes(`Question ${question} from conversation`),
        ) && theCardItWaitsOn(answerer) !== originalCard,
      'the unanswered question’s reminder to open its own turn',
    )
    await itsTurnEnds(answerer, surface)
  }
  /** These words go to it as a turn, and the block that turn carried is given back. */
  const theBlockOfATurn = async (
    id: string,
    words: string,
    from: RuntimeEventSink | typeof THE_APP_ITSELF,
    surface: RecordingSink,
  ): Promise<string> => {
    const before = handedOver(id).length
    await host.send(id, words, from)
    await waitFor(() => handedOver(id).length === before + 1, 'its words to be handed over')
    const handed = handedOver(id).at(-1) ?? ''
    expect(withoutWhatThisAppAdds(handed)).toContain(words)
    await itsTurnEnds(id, surface)
    return whatThisAppAdded(handed)
  }
  type TurnFactsReader = {
    prepareTurnBlock(session: { id: string }, piece: string | null): Promise<PreparedTurnBlock>
  }
  const renderPreparedEnd = (id: string, facts: TurnBlockFacts): string => {
    type CurrentLife = { id: string }
    const reader = host as unknown as {
      slots: Map<string, { session: CurrentLife | null }>
      turnWords: {
        whatThisAppAddsAtItsEnd(session: CurrentLife, facts: TurnBlockFacts): string
      }
    }
    const session = reader.slots.get(id)?.session
    if (session === undefined || session === null) throw new Error('no current life')
    return reader.turnWords.whatThisAppAddsAtItsEnd(session, facts)
  }
  const prepareEnd = async (id: string) =>
    (
      await host['prepareTurnBlock'](
        { id } as Parameters<(typeof host)['prepareTurnBlock']>[0],
        null,
      )
    ).facts
  const composedEndOfTheCurrentLife = async (id: string) =>
    renderPreparedEnd(id, await prepareEnd(id))

  /** A row every fold reads, put into a ledger by SQL: the store is not told. Nothing is written after it. */
  const aRowWrittenPastTheStore = (id: string): void => {
    db.prepare(
      'INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at) VALUES(?,?,0,?,?,?,?)',
    ).run(
      `past-the-store-${id}`,
      id,
      store.nextOrdinal(id),
      'status',
      JSON.stringify({ type: 'status', state: 'idle' }),
      tick(),
    )
  }
  /** What the window's look reads, every five seconds. */
  const theWindowLooks = (): void => {
    host.questionsForAPerson()
    host.whatEachConversationIsWaitingOn()
  }
  /** A worker with a piece from its giver, its first turn ended, and a window on it. */
  const aWorkerBetweenTurns = async (provider: Provider = 'claude') => {
    const made = await aWorkerHoldingWork(provider)
    const surface = new RecordingSink('webContents:8')
    host.claimSession(made.worker, surface)
    await waitFor(
      () => ledger(made.worker).some((event) => event.type === 'permission_request'),
      'its first turn to wait on its card',
    )
    return { ...made, surface }
  }

  for (const opening of ['start', 'resume'] as const) {
    it(`a held ${opening} registers its returned handle`, async () => {
      const seeded = await personOpens('worker')
      await waitFor(() => store.find(seeded)?.ref != null, 'seeded provider identity')
      await host.closeAll()
      host = buildHost(true)
      let release!: () => void
      const held = {
        opening,
        handle: null as FakeSessionHandle | null,
        waiting: new Promise<void>((done) => {
          release = done
        }),
        release: () => release(),
        closed: false,
      }
      heldReturn = held
      const priorLaunches =
        opening === 'resume' ? ledger(seeded).filter((one) => one.type === 'launched').length : 0
      const operation =
        opening === 'start'
          ? host.createSession(
              { provider: 'claude', profileId: 'worker', approvalMode: 'ask', cwd: root },
              window,
            )
          : host.resumeSession(seeded, window)
      const outcome = operation.then(
        () => ({ ok: true }),
        (error: unknown) => ({
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      try {
        await waitFor(() => held.handle !== null, 'provider return after skill preparation')
        const id = opening === 'start' ? `sess_${counter}` : seeded
        held.release()
        expect(await outcome).toEqual({ ok: true })
        expect(held.closed).toBe(false)
        expect(ledger(id).filter((one) => one.type === 'launched')).toHaveLength(priorLaunches + 1)
      } finally {
        held.release()
        heldReturn = null
      }
    })
  }

  it.each(['claude', 'codex'] as const)(
    '%s labels the age of an active work row',
    async (provider) => {
      const { pm, worker, piece, surface } = await aWorkerBetweenTurns(provider)
      await itsTurnEnds(worker, surface)
      started.at(-1)!.holdNextTurn()
      await host.send(worker, 'Continue the fictional work.', surface)
      await waitFor(
        () =>
          store.piecesOwnedBy(worker).some((row) => row.piece === piece && row.state === 'working'),
        'the selected piece to be working',
      )
      store.append(
        worker,
        store.nextOrdinal(worker),
        { type: 'work_status_set', piece, line: 'Fictional progress', by: worker },
        tick(),
      )
      clock += 19 * 60 * 60_000
      expect(await composedEndOfTheCurrentLife(pm)).toContain('being worked on · updated 19h ago')
    },
  )

  function skillsHost() {
    const source = readBuiltInSkills(join(import.meta.dirname, '../resources/built-in-skills'))
    host = buildHost(false, {
      prepareBuiltInSkills: ({ pack, ...input }) =>
        prepareBuiltInSkills({
          ...input,
          managedRoot: userData,
          shipped: () => source,
          ...(pack?.kind === 'read' ? { skills: pack.pack.skills } : {}),
        }),
      readInstructions: (provider, cwd, providerHome) => ({
        instructions: readSessionInstructions({ provider, cwd, providerHome, home: userData })
          .instructions,
        systemHint: undefined,
      }),
    })
  }
  it.each(['claude', 'codex'] as const)(
    '%s still opens a new identity with its ordinary default skills',
    async (provider) => {
      await personOpens('worker', provider)
      await host.closeAll()
      skillsHost()
      const sessionId = await personOpens('new-recipe-writer', provider)
      const skills = launchContexts.at(-1)?.context?.skills
      expect(skills?.length).toBeGreaterThanOrEqual(6)
      expect(skills?.length).toBeLessThanOrEqual(8)
      expect(
        skills?.every((one) =>
          BUILT_IN_SKILL_NAMES.includes(
            one.name.replace(/^brobot:/, '') as (typeof BUILT_IN_SKILL_NAMES)[number],
          ),
        ),
      ).toBe(true)
      expect(ledger(sessionId).some((event) => event.type === 'launched')).toBe(true)
    },
  )
  for (const provider of ['claude', 'codex'] as const)
    for (const opening of ['start', 'resume'] as const) {
      it(`${provider} ${opening} refuses registration after cancellation`, async () => {
        const seeded = await personOpens('worker', provider)
        await host.closeAll()
        skillsHost()
        let release!: () => void
        const held = {
          opening,
          handle: null as FakeSessionHandle | null,
          waiting: new Promise<void>((done) => {
            release = done
          }),
          release: () => release(),
          closed: false,
        }
        heldReturn = held
        const previous =
          opening === 'resume' ? ledger(seeded).filter((one) => one.type === 'launched').length : 0
        const operation =
          opening === 'start' ? personOpens('worker', provider) : host.resumeSession(seeded, window)
        const outcome = operation.then(
          () => true,
          () => false,
        )
        try {
          await waitFor(() => held.handle !== null, 'fictional native launch return')
          const sessionId = opening === 'start' ? `sess_${counter}` : seeded
          const closed = host.close(sessionId, window)
          held.release()
          expect(await outcome).toBe(false)
          await closed
          expect(held.closed).toBe(true)
          expect(ledger(sessionId).filter((one) => one.type === 'launched')).toHaveLength(previous)
          expect(ledger(sessionId).filter((one) => one.type === 'user_turn')).toHaveLength(0)
        } finally {
          held.release()
          heldReturn = null
        }
      })
    }

  it('reads a text pack once for each launch, and hands its skills and its instructions that one reading', async () => {
    const readings: TextPackRead[] = []
    const toInstructions: (TextPackRead | undefined)[] = []
    const extra: Partial<TestHostDeps> = {
      readTextPack: () => {
        const one: TextPackRead = {
          kind: 'refused',
          folder: `/fictional/pack-${String(readings.length)}`,
          refusal: { kind: 'core-missing' },
        }
        readings.push(one)
        return one
      },
      readInstructions: (provider, cwd, providerHome, _context, pack) => {
        toInstructions.push(pack)
        return {
          instructions: readSessionInstructions({ provider, cwd, providerHome, home: userData })
            .instructions,
          systemHint: undefined,
        }
      },
    }
    host = buildHost(true, extra)
    const worker = await personOpens('worker')
    expect(readings).toHaveLength(1)
    expect(packsGivenToSkills[0]).toBe(readings[0])
    expect(toInstructions[0]).toBe(readings[0])
    await host.closeAll()
    host = buildHost(true, extra)
    await host.resumeSession(worker, window)
    expect(readings).toHaveLength(2)
    expect(packsGivenToSkills[1]).toBe(readings[1])
    expect(toInstructions[1]).toBe(readings[1])
  })

  it.each(['claude', 'codex'] as const)(
    '%s stops repeating the installed skill list on launches, briefs, person turns, notices and resume',
    async (provider) => {
      // The launch text, and the skills the provider lists itself, at every launch.
      const told: string[] = []
      const bundle = readBuiltInSkills(join(import.meta.dirname, '../resources/built-in-skills'))
      const telling: Partial<TestHostDeps> = {
        prepareBuiltInSkills: (input) =>
          prepareBuiltInSkills({ ...input, managedRoot: userData, shipped: () => bundle }),
        readInstructions: (one, cwd, providerHome, context) => {
          told.push(thisConversationSpans(context, undefined, one).text)
          const read = readSessionInstructions({ provider: one, cwd, providerHome, home: userData })
          return { instructions: read.instructions, systemHint: undefined }
        },
      }
      const delegateListed = () =>
        launchContexts.at(-1)?.context?.skills.some((one) => one.name.endsWith('delegate'))
      host = buildHost(false, telling)
      const { worker, surface } = await aWorkerBetweenTurns(provider)
      await itsTurnEnds(worker, surface)
      const expected =
        'delegate — Before handoff: one fitting owner, reusable profile or service, and supported model.'
      const launchesBefore = told.length
      expect(launchesBefore).toBeGreaterThan(0)
      expect(delegateListed()).toBe(true)
      expect(handedOver(worker).at(-1)).not.toContain(expected)
      const person = await theBlockOfATurn(worker, 'Fictional person request.', surface, surface)
      expect(person).not.toContain(expected)
      const notice = await theBlockOfATurn(worker, 'Fictional app notice.', THE_APP_ITSELF, surface)
      expect(notice).not.toContain(expected)
      expect(notice).not.toContain('build-a-team — ')
      expect(notice).not.toContain('add-a-capability — ')
      await host.closeAll()
      host = buildHost(false, telling)
      await host.resumeSession(worker, surface)
      expect(launchContexts.at(-1)?.kind).toBe('resume')
      expect(told).toHaveLength(launchesBefore + 1)
      expect(delegateListed()).toBe(true)
      for (const text of told) expect(text).toContain('Your working directory is')
      for (const text of told) expect(text).not.toContain(expected)
      await host.send(worker, 'Fictional resumed request.', surface)
      await waitFor(
        () => handedOver(worker).some((one) => one.includes('Fictional resumed request.')),
        'resumed words',
      )
      expect(handedOver(worker).at(-1)).not.toContain(expected)
      await itsTurnEnds(worker, surface)
    },
  )

  describe('the new closing facts', () => {
    it.each(['claude', 'codex'] as const)(
      '%s lists current helpers after hundreds of ended pieces',
      checkGivenWorkFooter,
    )

    async function checkGivenWorkFooter(provider: Provider) {
      const pm = await personOpens('pm', provider)
      const parent = store.rootOf(pm)!
      const owners = Array.from({ length: 15 }, (_, i) => `fictional-owner-${i}`)
      for (const owner of owners)
        store.create({
          id: owner,
          provider,
          cwd: root,
          approvalMode: 'ask',
          profileId: 'worker',
          parentSessionId: pm,
        })
      const open: { piece: string; owner: string; label: string }[] = []
      const givenAt = tick()
      for (let i = 0; i < 535; i++) {
        const owner = owners[i % owners.length]!
        const piece = `fictional-piece-${String(i).padStart(4, '0')}`
        const number = store.numberUnder(parent.piece)
        const label = `${parent.label}.${number}`
        const title = 'Fictional work'
        const brief = 'Fictional brief'
        store.recordGive(
          {
            piece,
            parent: parent.piece,
            number,
            owner,
            givenBy: pm,
            title,
            brief,
            folder: null,
            inputs: [],
          },
          store.nextOrdinal(owner),
          { type: 'work_given', piece, parent: parent.piece, label, givenBy: pm, title, brief },
          givenAt,
        )
        if (i < 523)
          store.append(
            owner,
            store.nextOrdinal(owner),
            {
              type: 'work_replied',
              piece,
              outcome: 'done',
              summary: 'Fictional result',
              resources: [],
            },
            tick(),
          )
        else open.push({ piece, owner, label })
      }
      // Shared holders also have long histories of work from a different giver.
      // Those closed pieces must not change any word in this giver's footer.
      db.transaction(() => {
        for (const owner of owners)
          for (let i = 0; i < 100; i++) {
            const piece = `unrelated-${owner}-${i}`
            const number = store.numberUnder(parent.piece)
            const event = {
              type: 'work_given' as const,
              piece,
              parent: parent.piece,
              label: `${parent.label}.${number}`,
              givenBy: owners[0]!,
              title: 'Unrelated closed work',
              brief: 'Fictional history from another giver. '.repeat(64),
            }
            store.recordGive(
              { ...event, owner, number, folder: null, inputs: [] },
              store.nextOrdinal(owner),
              event,
              tick(),
            )
            store.append(
              owner,
              store.nextOrdinal(owner),
              { type: 'work_closed', piece, by: owners[0]! },
              tick(),
            )
          }
      })()
      const reader = host as unknown as TurnFactsReader
      const session = { id: pm, turnBlockSnapshot: EMPTY_TURN_BLOCK }
      const render = async () => {
        const pages: number[] = []
        const ownersRead = new Map<string, number>()
        const candidatesBefore = store.turnBlockCandidates
        const piecesBefore = store.turnBlockPiecesOwnedBy
        store.turnBlockCandidates = (giver, limit, after) => {
          expect(limit).toBeLessThanOrEqual(257)
          const rows = candidatesBefore(giver, limit, after)
          if (giver === pm && limit > 0) pages.push(rows?.length ?? 0)
          return rows
        }
        store.turnBlockPiecesOwnedBy = (owner, unread) => {
          ownersRead.set(owner, (ownersRead.get(owner) ?? 0) + 1)
          return piecesBefore(owner, unread)
        }
        let facts: Awaited<ReturnType<typeof reader.prepareTurnBlock>>['facts']
        try {
          facts = await reader.prepareTurnBlock(session, null).then((read) => read.facts)
        } finally {
          store.turnBlockCandidates = candidatesBefore
          store.turnBlockPiecesOwnedBy = piecesBefore
        }
        expect(pages).toEqual([open.length])
        // Card 591: of the 15 helpers, only the owners of open pieces are opened.
        expect([...ownersRead.keys()].filter((owner) => owner !== pm).sort()).toEqual(
          [...new Set(open.map((row) => row.owner))].sort(),
        )
        expect([...ownersRead.values()].every((count) => count === 1)).toBe(true)
        expect(facts.helpers.map((row) => row.piece)).toEqual(open.map((row) => row.piece))
        const changed = turnBlockChanges(
          { ...facts, person: true, conversation: 'conversation W1 · Fictional', now: tick() },
          session.turnBlockSnapshot,
        )
        session.turnBlockSnapshot = changed.next
        return whatThisAppAddsToATurn({
          now: tick(),
          aPersonStartedIt: true,
          thePersonLastWroteAt: null,
          questions: null,
          waiting: null,
          extra: changed.extra,
        })
      }
      const firstPage = store.turnBlockCandidates(pm, 257)
      expect(firstPage).toHaveLength(open.length)
      expect(firstPage?.slice(0, open.length).map((row) => row.piece)).toEqual(
        open.map((row) => row.piece).reverse(),
      )
      const recentlyChanged = open[2]!
      const ordinary = open.filter((row) => row !== recentlyChanged)
      for (const { owner, piece } of [...ordinary, recentlyChanged])
        store.append(
          owner,
          store.nextOrdinal(owner),
          { type: 'work_status_set', piece, line: 'Update', by: owner },
          tick(),
        )
      const shown = (footer: string) =>
        [...footer.matchAll(/^ {2}- (\S+) · /gm)].map((match) => match[1])
      const first = await render()
      expect(first.replace(/^It is .+$/m, 'It is <local date and time>.')).toBe(GIVEN_WORK_FOOTER)
      expect(first).toContain('Work you gave, still open:')
      expect(first).toContain('and 7 more: list_tasks\nUpdate outdated work with update_work.')
      expect(shown(first)).toEqual(ordinary.slice(0, 5).map((row) => row.label))
      expect(shown(await render())).toEqual(shown(first))
      const [stalled, person] = [open[10]!, open[11]!]
      store.append(
        stalled.owner,
        store.nextOrdinal(stalled.owner),
        { type: 'turn', state: 'completed' },
        tick(),
      )
      store.append(
        person.owner,
        store.nextOrdinal(person.owner),
        { type: 'user_turn', text: 'Fictional person request' },
        tick(),
      )
      store.append(
        person.owner,
        store.nextOrdinal(person.owner),
        { type: 'turn', state: 'completed' },
        tick(),
      )
      for (let i = 0; i < 2; i++) {
        const urgent = await render()
        expect(shown(urgent)).toEqual(
          [stalled, person, ...ordinary.slice(0, 3)].map((row) => row.label),
        )
        // Each holder is a conversation of its own, so each task sits directly under its holder's line.
        const underAli = (label: string, state: string) =>
          new RegExp(
            `^- conversation [^\\n]* · Ali(?: · context \\d+%)?\\n {2}- ${label.replace(/\./g, '\\.')} · ${state}`,
            'm',
          )
        expect(urgent).toMatch(underAli(stalled.label, 'no wait set'))
        expect(urgent).toMatch(underAli(person.label, 'waiting on the person'))
        expect(urgent).not.toContain("Helpers' status is not fully available")
      }
      const ended = open.pop()!
      store.append(
        ended.owner,
        store.nextOrdinal(ended.owner),
        {
          type: 'work_replied',
          piece: ended.piece,
          outcome: 'done',
          summary: 'Fictional ending',
          resources: [],
        },
        tick(),
      )
      const after = await render()
      expect(after).toContain('and 6 more: list_tasks')
      expect(after).not.toContain('task ' + ended.label + ' · ')
      const empty = await composedEndOfTheCurrentLife(await personOpens('worker', provider))
      expect(empty).not.toContain(TURN_BLOCK_WORDS.helpersHeading)
      expect(empty.split(TURN_BLOCK_WORDS.updateGivenWork)).toHaveLength(2)
    }

    it('omits the unreadable given task and leaves the work list incomplete', async () => {
      const { pm, worker } = await aWorkerHoldingWork()
      db.prepare(
        'INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at) VALUES(?,?,0,?,?,?,?)',
      ).run('fictional-unread-row', worker, store.nextOrdinal(worker), 'status', '{', tick())
      const facts = await (host as unknown as TurnFactsReader)
        .prepareTurnBlock({ id: pm }, null)
        .then((read) => read.facts)
      expect(facts.helpers).toEqual([])
      expect(facts.nobodyWaiting).toBe(false)
      const changed = turnBlockChanges(
        { ...facts, person: true, conversation: 'conversation W1 · Fictional', now: tick() },
        EMPTY_TURN_BLOCK,
      )
      const block = whatThisAppAddsToATurn({
        now: tick(),
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: null,
        waiting: null,
        extra: changed.extra,
      })
      expect(block).toContain('list_tasks shows the work you gave.')
      expect(block).not.toContain('status unknown')
      expect(block).not.toContain(TURN_BLOCK_WORDS.nobody)
      expect(block).not.toContain('no change')
    })

    it('names the person in a helper row after the helper answers their own words', async () => {
      const { pm, worker, piece, surface } = await aWorkerBetweenTurns()
      await itsTurnEnds(worker, surface)
      await waitFor(
        () => ledger(pm).some((event) => event.type === 'permission_request'),
        'the giver to wait on the stalled-work notice',
      )
      expect(giverStallReceipts(store, pm)).toContainEqual(
        expect.objectContaining({
          type: 'work_reconciliation',
          piece,
          step: 'giver',
          outcome: 'delivered',
        }),
      )
      await itsTurnEnds(pm, window)
      await theBlockOfATurn(worker, 'Fictional request from the person.', surface, surface)
      const held = store.piecesOwnedBy(worker).find((row) => row.piece === piece)
      expect(held?.state).toBe('waiting-on-the-person-who-wrote')
      const block = await theBlockOfATurn(pm, 'Fictional request to the giver.', window, window)
      const row = block.split('\n').find((line) => line.startsWith(`  - ${held!.label} · `))
      expect(row).toContain(' · waiting on the person')
      expect(row).not.toContain(' · waiting on you')
    })

    it('shows the root work, and never replaces it with a child', async () => {
      const { pm, worker, piece } = await aWorkerHoldingWork()
      const rootWork = store.rootOf(pm)!
      const facts = host as unknown as TurnFactsReader
      const blockFacts = await facts.prepareTurnBlock({ id: pm }, piece).then((read) => read.facts)
      expect(blockFacts.current).toMatchObject({ label: rootWork.label })
      expect(blockFacts.helpers?.map((row) => row.label)).toContain(
        store.piecesOwnedBy(worker)[0]!.label,
      )
    })

    it('distinguishes absent root lines from malformed newest title and status rows', async () => {
      const pm = await personOpens('pm', 'claude', 'auto')
      const rootWork = store.rootOf(pm)!
      const reader = host as unknown as TurnFactsReader
      const composed = async () =>
        whatThisAppAddsToATurn({
          now: clock,
          aPersonStartedIt: true,
          thePersonLastWroteAt: null,
          questions: null,
          waiting: null,
          extra: {
            currentWork: (
              await reader.prepareTurnBlock({ id: pm }, null).then((read) => read.facts)
            ).current,
          },
        })
      db.prepare(
        "DELETE FROM events WHERE session_id = ? AND type IN ('work_retitled','work_status_set')",
      ).run(pm)
      expect(await composed()).toContain(`Your current work: task ${rootWork.label} · untitled,`)
      const append = (type: string, payload: string) => {
        const id = `root-line-${counter++}`
        db.prepare(
          'INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at) VALUES(?,?,0,?,?,?,?)',
        ).run(id, pm, store.nextOrdinal(pm), type, payload, tick())
        return id
      }
      append(
        'work_retitled',
        JSON.stringify({ type: 'work_retitled', piece: rootWork.piece, title: 'Known work' }),
      )
      append(
        'work_status_set',
        JSON.stringify({
          type: 'work_status_set',
          piece: rootWork.piece,
          line: 'Known status',
          by: pm,
        }),
      )
      expect(await composed()).toContain(`Your current work: task ${rootWork.label} · Known work,`)
      for (const [type, payload] of [
        [
          'work_retitled',
          JSON.stringify({ type: 'work_retitled', piece: rootWork.piece, title: 7 }),
        ],
        [
          'work_status_set',
          JSON.stringify({ type: 'work_status_set', piece: rootWork.piece, line: 'torn', by: 7 }),
        ],
        ['work_retitled', '{broken'],
        ['work_status_set', '{broken'],
      ]) {
        const id = append(type!, payload!)
        expect(store.turnBlockRootLines(rootWork.piece)).toBeNull()
        const words = await composed()
        expect(words).toContain(TURN_BLOCK_WORDS.currentUnavailable)
        expect(words).not.toContain('Known status')
        expect(words).not.toContain('Known work')
        db.prepare('DELETE FROM events WHERE id = ?').run(id)
        expect(await composed()).toContain('Known work,')
      }
    })

    it('acknowledges a turn hint only after a matching actual host handover', async () => {
      const pm = await personOpens('pm', 'claude', 'auto')
      type ControlledSession = {
        id: string
        handle: FakeSessionHandle
        turnBlockSnapshot: TurnBlockSnapshot
        pendingTurnBlock: { next: TurnBlockSnapshot; words: string } | null
      }
      const inputFacts = {
        helpers: [
          {
            piece: 'open-helper',
            label: 'W1.1',
            owner: 'open-owner',
            conversation: 'conversation W1.1 · Work',
            name: 'Lena',
            state: 'being worked on',
            givenAt: 1,
            changedAt: null,
            urgent: false,
          },
        ],
        questions: [],
        personWait: '[]',
        nobodyWaiting: true,
        replyQuestionTurn: 'fictional-person-reply',
        current: { kind: 'none' as const },
      }
      const reader = host as unknown as {
        slots: Map<string, { session: ControlledSession | null }>
        prepareTurnBlock(session: ControlledSession, piece: null): Promise<PreparedTurnBlock>
        publishOurs(
          session: ControlledSession,
          event: { type: 'user_turn'; text: string; attribution: 'app_authored' },
        ): void
      }
      const session = reader.slots.get(pm)!.session!
      const before = EMPTY_TURN_BLOCK
      session.turnBlockSnapshot = before
      const sendBefore = session.handle.send
      const handover = host['turnHandover']
      const send = () =>
        handover.handToProvider(
          session as unknown as Parameters<typeof handover.handToProvider>[0],
          'ready',
          [],
          null,
          null,
          null,
          null,
          { attribution: 'app_authored' },
          undefined,
          undefined,
          { ...inputFacts, helpersIncomplete: false, openHeldCount: 0 },
        ).accepted
      const stillEligible = () => {
        expect(session.turnBlockSnapshot).toBe(before)
        const words = session.pendingTurnBlock!.words
        expect(words).toMatch(/ · Lena(?: · context \d+%)?\n {2}- W1\.1 · /)
        expect(words).toContain(TURN_BLOCK_WORDS.nobody)
        expect(words).toContain(TURN_BLOCK_WORDS.replyQuestion)
      }
      try {
        session.handle.send = () => Promise.reject(new Error('fictional refused handover'))
        await expect(send()).rejects.toThrow('fictional refused handover')
        stillEligible()
        let release!: () => void
        session.handle.send = () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
        const held = send()
        stillEligible()
        release()
        await held
        stillEligible()
        reader.publishOurs(session, {
          type: 'user_turn',
          text: 'different words',
          attribution: 'app_authored',
        })
        stillEligible()
        const matched = send()
        release()
        await matched
        const expected = session.pendingTurnBlock!.next
        reader.publishOurs(session, {
          type: 'user_turn',
          text: 'ready',
          attribution: 'app_authored',
        })
        expect(session.turnBlockSnapshot).toBe(expected)
        expect(session.pendingTurnBlock).toBeNull()
        expect(session.turnBlockSnapshot.hintedTurn).toBe(inputFacts.replyQuestionTurn)
        const next = send()
        release()
        await next
        expect(session.pendingTurnBlock!.words).toMatch(
          / · Lena(?: · context \d+%)?\n {2}- W1\.1 · /,
        )
        expect(session.pendingTurnBlock!.words).not.toContain(TURN_BLOCK_WORDS.nobody)
        expect(session.pendingTurnBlock!.words).not.toContain(TURN_BLOCK_WORDS.replyQuestion)
      } finally {
        session.handle.send = sendBefore
      }
    })

    for (const missing of [false, true])
      it(`refreshes local facts at send after preparation, missing stamp=${missing}`, async () => {
        const { pm, pmTools, piece } = await aWorkerHoldingWork()
        const root = store.rootOf(pm)!
        const question = await asks(pmTools, root.piece, QUESTION_ONE)
        const prepare = host['prepareTurnBlock'].bind(host)
        const sampler = host['windowReads'].sample.bind(host['windowReads'])
        if (missing) host['windowReads'].sample = () => null
        host['prepareTurnBlock'] = async (...args) => {
          const answer = await prepare(...args)
          if (args[0].id === pm) {
            if (!missing) expect(answer.facts.helpers.map((row) => row.piece)).toContain(piece)
            store.append(
              pm,
              store.nextOrdinal(pm),
              {
                type: 'work_retitled',
                piece: root.piece,
                title: 'Fresh local title',
                by: pm,
              },
              tick(),
            )
          }
          return answer
        }
        try {
          await host.send(pm, 'Read fresh local work', window)
          await waitFor(
            () => handedOver(pm).some((text) => text.includes('Read fresh local work')),
            'the input to arrive',
          )
          const sent = handedOver(pm).find((text) => text.includes('Read fresh local work'))!
          expect(sent).toContain('Fresh local title')
          expect(sent).toContain(question)
          expect(sent).not.toContain(TURN_BLOCK_WORDS.nobody)
          expect(sent).not.toContain(TURN_BLOCK_WORDS.helpersHeading)
          expect(sent).toContain('list_tasks shows the work you gave.')
        } finally {
          host['prepareTurnBlock'] = prepare
          host['windowReads'].sample = sampler
        }
      })

    it('a Send goes on once the helper list has taken two seconds, asks the reader nothing more, and says only less', async () => {
      const { pm, pmTools } = await aWorkerHoldingWork()
      const question = await asks(pmTools, store.rootOf(pm)!.piece, QUESTION_ONE)
      const reads = host['windowReads']
      const readAtStamp = reads.readAtStamp.bind(reads)
      const askedFor: string[] = []
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      reads.readAtStamp = async (...args) => {
        if (args[0].kind !== 'turn-block-candidates') return readAtStamp(...args)
        askedFor.push(args[0].sessionId)
        await held
        return readAtStamp(...args)
      }
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const settle = async (until: () => boolean): Promise<void> => {
        for (let look = 0; look < 300 && !until(); look++)
          await new Promise((resolve) => setImmediate(resolve))
      }
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      let answered = false
      try {
        const sending = host.send(pm, 'Go on without the list', window).then(() => {
          answered = true
        })
        await settle(() => askedFor.length > 0)
        expect(askedFor.length).toBeGreaterThan(0)
        // The helper list is being read, and the read is held back: inside the limit the Send waits.
        await vi.advanceTimersByTimeAsync(1_900)
        await settle(() => answered)
        expect(answered).toBe(false)
        // Past the limit it goes, while the read is still held back.
        await vi.advanceTimersByTimeAsync(600)
        await settle(() => answered)
        expect(answered).toBe(true)
        const askedByThen = askedFor.length
        vi.useRealTimers()
        await sending
        await waitFor(
          () => handedOver(pm).some((text) => text.includes('Go on without the list')),
          'the input to arrive',
        )
        const sent = handedOver(pm).find((text) => text.includes('Go on without the list'))!
        process.stderr.write('SENT-BEGIN\n' + sent + '\nSENT-END\n')
        // What the agent gets says less and nothing false: its open question stays, the list of
        // helpers is replaced by the pointer, and it is not told that nobody waits or that no work is open.
        expect(sent).toContain(question)
        expect(sent).toContain('list_tasks shows the work you gave.')
        expect(sent).not.toContain(TURN_BLOCK_WORDS.helpersHeading)
        expect(sent).not.toContain(TURN_BLOCK_WORDS.nobody)
        // The late read ends; nothing more is asked of the reader, and the limit is logged.
        release()
        await settle(() => false)
        expect(askedFor).toHaveLength(askedByThen)
        const lines = warned.mock.calls.map((call) => String(call[0]))
        expect(
          lines.filter((line) => line.startsWith(`turn block limit passed for ${pm} after `)),
        ).not.toHaveLength(0)
      } finally {
        release()
        vi.useRealTimers()
        reads.readAtStamp = readAtStamp
        warned.mockRestore()
      }
    })

    it('keeps known own questions while incomplete helpers prevent an empty claim', async () => {
      const { pm, worker, pmTools } = await aWorkerHoldingWork()
      const question = await asks(pmTools, store.rootOf(pm)!.piece, QUESTION_ONE)
      const facts = host as unknown as TurnFactsReader
      const before = store.turnBlockCandidates
      store.turnBlockCandidates = () =>
        Array.from({ length: 257 }, (_, i) => ({ piece: `fiction-${i}`, owner: worker }))
      try {
        const overflow = await facts.prepareTurnBlock({ id: pm }, null).then((read) => read.facts)
        expect(overflow.helpers).toEqual([])
        expect(overflow.helpersIncomplete).toBe(true)
        expect(overflow.nobodyWaiting).toBe(false)
        expect(overflow.personWait).toBeNull()
        expect(overflow.questions?.map((row) => row.id)).toContain(question)
      } finally {
        store.turnBlockCandidates = before
      }
      db.prepare(
        'INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at) VALUES(?,?,0,?,?,?,?)',
      ).run('broken-helper', worker, store.nextOrdinal(worker), 'status', '{', tick())
      expect(
        (await facts.prepareTurnBlock({ id: pm }, null).then((read) => read.facts)).nobodyWaiting,
      ).toBe(false)
    })

    it('opens at most 32 helper ledgers, before reading any overflowing owner', async () => {
      const { pm, worker } = await aWorkerHoldingWork()
      const template = store.piecesOwnedBy(worker)[0]!
      const candidates = Array.from({ length: 33 }, (_, i) => ({
        piece: `fiction-piece-${i}`,
        owner: `fiction-owner-${i}`,
      }))
      const candidatesBefore = store.turnBlockCandidates
      const piecesBefore = store.turnBlockPiecesOwnedBy
      const touched: string[] = []
      store.turnBlockCandidates = (giver, limit) => (giver === pm ? candidates.slice(0, limit) : [])
      store.turnBlockPiecesOwnedBy = (owner, unread) => {
        const candidate = candidates.find((row) => row.owner === owner)
        if (candidate === undefined) return piecesBefore(owner, unread)
        touched.push(owner)
        return [{ ...template, piece: candidate.piece, owner, giver: pm }]
      }
      try {
        const facts = await (host as unknown as TurnFactsReader)
          .prepareTurnBlock({ id: pm }, null)
          .then((read) => read.facts)
        expect(touched).toEqual(candidates.slice(0, 32).map((row) => row.owner))
        expect(facts.helpers).toHaveLength(32)
        expect(facts.helpersIncomplete).toBe(true)
        expect(facts.nobodyWaiting).toBe(false)
      } finally {
        store.turnBlockCandidates = candidatesBefore
        store.turnBlockPiecesOwnedBy = piecesBefore
      }
    })

    it('reads helper names without changing the independently known person queue', async () => {
      const { pm, worker } = await aWorkerHoldingWork('claude', 'auto')
      await waitFor(
        () => store.piecesOwnedBy(worker).some((row) => row.state === 'stalled'),
        'the auto fake turn to finish without a permission',
      )
      await waitFor(
        () =>
          giverStallReceipts(store, pm).some(
            (receipt) =>
              'step' in receipt && receipt.step === 'giver' && receipt.outcome === 'delivered',
          ),
        'the giver notice delivery to be recorded',
      )
      await waitFor(
        () => turnsEnded(pm) >= 1 && host['slots'].get(pm)?.session?.handle.status() === 'idle',
        'the automatic giver notice turn to finish',
      )
      expect(ledger(worker).some((event) => event.type === 'permission_request')).toBe(false)
      const read = host as unknown as TurnFactsReader
      expect(
        (await read.prepareTurnBlock({ id: pm }, null).then((read) => read.facts)).nobodyWaiting,
      ).toBe(true)
      const reachBefore = host.withinMessagingReach
      const nameBefore = host.whatToCallTheConversation
      const replyBefore = store.replyQuestionWithoutARequest
      store.replyQuestionWithoutARequest = (id) => {
        expect(id).toBe(pm)
        return 'fictional-ended-person-question'
      }
      const named: string[] = []
      host.withinMessagingReach = () => false
      host.whatToCallTheConversation = (id) => {
        named.push(id)
        return nameBefore.call(host, id)
      }
      try {
        const facts = await (host as unknown as TurnFactsReader)
          .prepareTurnBlock({ id: pm }, null)
          .then((read) => read.facts)
        expect(facts.helpers).toHaveLength(1)
        expect(facts.nobodyWaiting).toBe(true)
        expect(named).toContain(worker)
        expect(facts.replyQuestionTurn).toBe('fictional-ended-person-question')
      } finally {
        host.withinMessagingReach = reachBefore
        host.whatToCallTheConversation = nameBefore
        store.replyQuestionWithoutARequest = replyBefore
      }
    })

    it('reads a queued service piece from supplied bounded facts, with no fallback read', async () => {
      const { worker, surface } = await aWorkerBetweenTurns()
      await itsTurnEnds(worker, surface)
      const active = store.piecesOwnedBy(worker)[0]!
      expect(active.state).toBe('stalled')
      const queued = {
        ...active,
        piece: 'fictional-queued',
        label: 'W1.99',
        state: 'waiting' as const,
        messageId: 'fictional-held',
      }
      delete queued.briefHandedOver
      expect(queued.briefHandedOver).toBeUndefined()
      const hostFacts = host['roster'] as unknown as { theServiceOf(id: string): object | null }
      const reader = host['serviceStarts']
      const services = host['serviceConversations']
      const originals = [
        hostFacts.theServiceOf,
        services.theQueueOf,
        reader.queuedAhead,
        reader.whenItsActivePieceStalled,
      ] as const
      hostFacts.theServiceOf = () => ({})
      const noFallback = (): never => {
        throw new Error('unbounded queue fallback')
      }
      services.theQueueOf = noFallback
      reader.queuedAhead = noFallback
      reader.whenItsActivePieceStalled = noFallback
      try {
        const got = reader.withItsPlaceInTheQueue(queued, {
          pieces: [active, queued],
          waits: () => ({ answers: new Set(), aPerson: false, childrenOpen: new Set() }),
        })
        expect(got.state).toBe('waiting')
        expect(got.queuedBehind).toBe(1)
        expect(got.queueStalledAt).toBe(active.stalledAt)
        expect(got.piece).toBe(queued.piece)
      } finally {
        ;[
          hostFacts.theServiceOf,
          services.theQueueOf,
          reader.queuedAhead,
          reader.whenItsActivePieceStalled,
        ] = originals
      }
    })

    it('checks the complete main reply tail, not a preview or a child message', async () => {
      const pm = await personOpens('pm')
      await theBlockOfATurn(pm, 'answer me', window, window)
      const closed = db
        .prepare('SELECT id FROM turn WHERE session_id = ? ORDER BY ordinal DESC LIMIT 1')
        .get(pm) as { id: string }
      const append = (id: string, text: string, child = false): void => {
        db.prepare(
          'INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at,turn_id) VALUES(?,?,0,?,?,?,?,?)',
        ).run(
          id,
          pm,
          store.nextOrdinal(pm),
          'assistant_message',
          JSON.stringify({
            type: 'assistant_message',
            text,
            ...(child ? { parentToolCallId: 'child-tool' } : {}),
          }),
          tick(),
          closed.id,
        )
      }
      db.prepare(
        "DELETE FROM events WHERE turn_id = ? AND type IN ('permission_request', 'request_routed')",
      ).run(closed.id)
      append('long-main', 'x'.repeat(12_000) + '?\n\t')
      expect(store.replyQuestionWithoutARequest(pm)).toBe(closed.id)
      append('child-message', 'Child declaration.', true)
      expect(store.replyQuestionWithoutARequest(pm)).toBe(closed.id)
      append('main-declaration', 'The reply is complete.')
      expect(store.replyQuestionWithoutARequest(pm)).toBeNull()
      append('final-question', 'Still needed?')
      db.prepare("UPDATE turn SET end_reason = 'interrupted' WHERE id = ?").run(closed.id)
      expect(store.replyQuestionWithoutARequest(pm)).toBeNull()
    })

    it('does not hint if that turn opened a person request even after it ended', async () => {
      const pm = await personOpens('pm')
      await theBlockOfATurn(pm, 'answer me', window, window)
      const closed = db
        .prepare('SELECT id FROM turn WHERE session_id = ? ORDER BY ordinal DESC LIMIT 1')
        .get(pm) as { id: string }
      db.prepare(
        'INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at,turn_id) VALUES(?,?,0,?,?,?,?,?)',
      ).run(
        'question-after-request',
        pm,
        store.nextOrdinal(pm),
        'assistant_message',
        JSON.stringify({ type: 'assistant_message', text: 'Need anything else?' }),
        tick(),
        closed.id,
      )
      // The fake provider opened a real permission on this turn, then this fixture answered it.
      expect(ledger(pm).some((event) => event.type === 'permission_request')).toBe(true)
      expect(store.replyQuestionWithoutARequest(pm)).toBeNull()
    })
  })

  describe('the words', () => {
    const NOW = new Date(2026, 9, 9, 10, 42).getTime()
    const MINUTE = 60_000

    it('⚑ its open questions: one line each with its id, its age and its first line, the oldest five and a count of the rest', () => {
      const one = (n: number, minutesAgo: number, prompt: string) => ({
        id: `req_${String(n)}`,
        askedAt: NOW - minutesAgo * MINUTE,
        prompt,
      })
      const two = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: [one(1, 190, `${QUESTION_ONE}\nmore of it`), one(2, 20, QUESTION_TWO)],
        waiting: null,
      }).split('\n')
      expect(two.slice(3)).toEqual([
        "Questions you're waiting on:",
        `- req_1 to the person, asked 3 hours ago: “${QUESTION_ONE}”`,
        `- req_2 to the person, asked 20 minutes ago: “${QUESTION_TWO}”`,
        "Withdraw one you don't need with withdraw_question; withdraw your questions about a task when it ends.",
      ])
      const seven = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: [1, 2, 3, 4, 5, 6, 7].map((n) => one(n, 0, n === 3 ? 'x'.repeat(81) : '')),
        waiting: null,
      }).split('\n')
      expect(seven.slice(3)).toEqual([
        "Questions you're waiting on:",
        '- req_1 to the person, asked just now',
        '- req_2 to the person, asked just now',
        `- req_3 to the person, asked just now: “${'x'.repeat(80)}…”`,
        '- req_4 to the person, asked just now',
        '- req_5 to the person, asked just now',
        'and 2 more: list_questions',
        "Withdraw one you don't need with withdraw_question; withdraw your questions about a task when it ends.",
      ])
      expect(OPEN_QUESTIONS_NAMED).toBe(5)
      const single = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: [one(1, 1, 'q')],
        waiting: null,
      })
      expect(single).toContain(
        "Questions you're waiting on:\n- req_1 to the person, asked 1 minute ago: “q”",
      )
    })

    it('⚑ who waits on it: each giver with the piece, then each asker with its question’s id and age', () => {
      const block = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: false,
        thePersonLastWroteAt: null,
        questions: null,
        waiting: {
          givers: [{ who: 'Ada (the owner of W1 · Bake)', work: 'W1.2 · Build the pages' }],
          askers: [{ who: 'Ali', id: 'req_9', askedAt: NOW - 2 * 24 * 60 * MINUTE }],
        },
      }).split('\n')
      expect(block.slice(3)).toEqual([
        'Waiting on you:',
        '- Ada (the owner of W1 · Bake) gave you task W1.2 · Build the pages and is waiting for it.',
        '- Ali asked you req_9 2 days ago. Answer it with answer_question.',
      ])
    })

    it('empty question lists alone cannot establish an empty person queue', () => {
      const none = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: [],
        waiting: { givers: [], askers: [] },
      })
      const notGiven = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: null,
        waiting: null,
      })
      expect(none).toBe(notGiven)
      expect(none.split('\n')).toHaveLength(3)
      const knownEmpty = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: [],
        waiting: { givers: [], askers: [] },
        extra: { nobodyWaiting: true },
      })
      expect(knownEmpty).toContain(TURN_BLOCK_WORDS.nobody)
      expect(knownEmpty.split('\n')).toHaveLength(4)
      for (const word of ['question', 'Waiting', 'nothing', 'nobody', 'no one', 'None', 'none']) {
        expect(none, word).not.toContain(word)
      }
    })

    it('⚑ an age is said in the largest whole unit', () => {
      expect(howLongAgo(NOW - 59_000, NOW)).toBe('just now')
      expect(howLongAgo(NOW - MINUTE, NOW)).toBe('1 minute ago')
      expect(howLongAgo(NOW - 59 * MINUTE, NOW)).toBe('59 minutes ago')
      expect(howLongAgo(NOW - 60 * MINUTE, NOW)).toBe('1 hour ago')
      expect(howLongAgo(NOW - 23 * 60 * MINUTE, NOW)).toBe('23 hours ago')
      expect(howLongAgo(NOW - 24 * 60 * MINUTE, NOW)).toBe('1 day ago')
    })
  })

  describe('the time, and what the person has read', () => {
    it('🔴 a person’s message is handed over whole, and the block comes after it: the time, and no word of what they have read', async () => {
      const { worker, surface } = await aWorkerBetweenTurns()
      await itsTurnEnds(worker, surface)
      const block = await theBlockOfATurn(worker, 'what are you doing?', surface, surface)
      const lines = block.split('\n')
      expect(lines.slice(0, 2)).toEqual([THE_BLOCK_BEGINS, THE_MARKER])
      expect(lines[2]).toMatch(/^It is .+\.$/)
      expect(block).not.toContain('last wrote')
      // ⚑ The turn's row keeps the whole text it was handed, the block with it.
      const kept = ledger(worker)
        .flatMap((event) => (event.type === 'user_turn' ? [event] : []))
        .at(-1)
      expect(kept?.text).toBe('what are you doing?')
      expect(kept?.sent?.endsWith(block)).toBe(true)
      expect(withoutWhatThisAppAdds(kept?.sent ?? '').endsWith('what are you doing?')).toBe(true)
    })

    it('🔴 a turn this app started says when the person last wrote, and nothing about it before they ever wrote', async () => {
      const { worker, surface } = await aWorkerBetweenTurns()
      await itsTurnEnds(worker, surface)
      const first = await theBlockOfATurn(worker, 'the app speaking', THE_APP_ITSELF, surface)
      expect(first.split('\n')[1]).toBe(THE_MARKER)
      expect(first).not.toMatch(/last wrote|wrote here/)

      await theBlockOfATurn(worker, 'a person writes', surface, surface)
      const second = await theBlockOfATurn(worker, 'the app again', THE_APP_ITSELF, surface)
      expect(second).toMatch(/The person last wrote in this conversation at [^.]+\.(?:\n|$)/)
      expect(second).not.toContain('last time the person wrote here is unknown')
    })

    it('⚑ after a restart, when the person last wrote is read off its ledger — among its newest 200 turns, and no further', async () => {
      const { worker, surface } = await aWorkerBetweenTurns()
      await itsTurnEnds(worker, surface)
      expect(store.whenAPersonLastWrote(worker)).toBeNull()
      await theBlockOfATurn(worker, 'a person writes', surface, surface)
      const wrote = store.whenAPersonLastWrote(worker)
      expect(wrote).not.toBeNull()
      await host.closeAll()

      // A life that continues the recording knows it: its first turn, of this app's words, says so.
      host = buildHost()
      await host.resumeSession(worker, surface)
      await host.send(worker, 'a note after a restart', THE_APP_ITSELF)
      await waitFor(
        () => handedOver(worker).some((one) => one.includes('a note after a restart')),
        'its first words after the start',
      )
      expect(whatThisAppAdded(handedOver(worker).at(-1) ?? '')).toMatch(
        /The person last wrote in this conversation at [^.]+\.(?:\n|$)/,
      )
      await host.closeAll()

      // ⚑ The bound: with 199 turns this app wrote since, theirs is the 200th newest and is found…
      const theirs = store.whenAPersonLastWrote(worker)
      expect(theirs).not.toBeNull()
      const anAppsTurn = (n: number): void => {
        store.append(
          worker,
          store.nextOrdinal(worker),
          {
            type: 'user_turn',
            text: `this app wrote ${String(n)}`,
            attribution: 'app_authored',
            appNotice: 'a-scheduled-job-that-will-not-run',
          },
          tick(),
        )
      }
      for (let n = 0; n < PERSON_LAST_WROTE_WITHIN_TURNS - 1; n++) anAppsTurn(n)
      expect(store.whenAPersonLastWrote(worker)).toBe(theirs)
      // ⛔ …and with one more it is the 201st: not read, which is said as *not recently*.
      anAppsTurn(PERSON_LAST_WROTE_WITHIN_TURNS)
      expect(store.whenAPersonLastWrote(worker)).toBeNull()
    })
  })

  describe('current open questions, with existing waiting notices', () => {
    it('reads current questions before any window look, including recent turns', async () => {
      const { worker, surface, workerTools, piece } = await aWorkerBetweenTurns()
      const one = await asks(workerTools, piece, QUESTION_ONE)
      const two = await asks(workerTools, piece, QUESTION_TWO)
      await itsTurnEnds(worker, surface)

      // Turn-end reconciliation reads current questions before any window look too.
      expect(store.routedRequestsOf(worker)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ requestId: one }),
          expect.objectContaining({ requestId: two }),
        ]),
      )
      const reader = host as unknown as {
        prepareTurnBlock(session: { id: string }, piece: string | null): Promise<unknown>
      }
      const factsBefore = reader.prepareTurnBlock
      const candidatesBefore = store.turnBlockCandidates
      const piecesBefore = store.turnBlockPiecesOwnedBy
      const routedBefore = store.routedRequestsOf
      const raisedBefore = store.questionsRaisedIn
      let reading = false
      let observations = 0
      let candidateCount = 0
      const owners = new Set<string>()
      const watch =
        <A extends unknown[], R>(read: (owner: string, ...args: A) => R) =>
        (owner: string, ...args: A): R => {
          if (reading) owners.add(owner)
          return read(owner, ...args)
        }
      store.turnBlockPiecesOwnedBy = watch(piecesBefore)
      store.routedRequestsOf = watch(routedBefore)
      store.questionsRaisedIn = watch(raisedBefore)
      store.turnBlockCandidates = (giver, limit) => {
        const rows = candidatesBefore(giver, limit)
        if (reading) {
          expect(limit).toBeLessThanOrEqual(257)
          candidateCount += rows?.length ?? 0
        }
        return rows
      }
      reader.prepareTurnBlock = async (...args) => {
        const changes = () => (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
        const before = changes()
        reading = true
        try {
          return await factsBefore.call(reader, ...args)
        } finally {
          reading = false
          observations += 1
          expect(changes()).toBe(before)
          expect(owners.size).toBeLessThanOrEqual(33)
          expect(candidateCount).toBeLessThanOrEqual(256)
        }
      }
      let before: string
      try {
        before = await theBlockOfATurn(worker, 'what are you doing?', surface, surface)
        expect(observations).toBe(1)
        expect(owners).toContain(worker)
      } finally {
        reader.prepareTurnBlock = factsBefore
        store.turnBlockCandidates = candidatesBefore
        store.turnBlockPiecesOwnedBy = piecesBefore
        store.routedRequestsOf = routedBefore
        store.questionsRaisedIn = raisedBefore
      }
      // The reconciler's read also makes the two-line giver notice available. The current work,
      // unchanged since the worker's last turn, is not said again.
      expect(before.split('\n')).toHaveLength(9)
      expect(before).toContain('Waiting on you:')
      expect(before).toContain("Questions you're waiting on:")
      expect(before).toContain(`- ${one} to the person, asked just now: “${QUESTION_ONE}”`)
      expect(before).toContain(`- ${two} to the person, asked just now: “${QUESTION_TWO}”`)
      expect(before).not.toContain('Nothing of yours is waiting on the person.')

      theWindowLooks()
      const after = await theBlockOfATurn(worker, 'and now?', surface, surface)
      const lines = after.split('\n')
      expect(lines.slice(3, 7)).toEqual([
        "Questions you're waiting on:",
        `- ${one} to the person, asked just now: “${QUESTION_ONE}”`,
        `- ${two} to the person, asked just now: “${QUESTION_TWO}”`,
        "Withdraw one you don't need with withdraw_question; withdraw your questions about a task when it ends.",
      ])
      expect(lines[7]).toBe('Waiting on you:')
      expect(lines[8]).toMatch(/^- .+ gave you task W\S+ and is waiting for it\.$/)
      expect(lines).toHaveLength(9)
    })

    it('a new question is read immediately, and direct ledger writes invalidate the cached views', async () => {
      const { worker, surface, workerTools, piece } = await aWorkerBetweenTurns()
      const one = await asks(workerTools, piece, QUESTION_ONE)
      await itsTurnEnds(worker, surface)
      theWindowLooks()
      const kept = await theBlockOfATurn(worker, 'first', surface, surface)
      expect(kept).toContain(`- ${one} to the person, asked just now`)

      // It asks again in a turn: its ledger grows, and what was kept is no longer current.
      const before = handedOver(worker).length
      await host.send(worker, 'second', surface)
      await waitFor(() => handedOver(worker).length === before + 1, 'its words to be handed over')
      const two = await asks(workerTools, piece, QUESTION_TWO)
      await itsTurnEnds(worker, surface)
      const stale = await theBlockOfATurn(worker, 'third', surface, surface)
      expect(stale).toContain("Questions you're waiting on:")
      expect(stale).toContain(one)
      expect(stale).toContain(two)

      theWindowLooks()
      const current = await theBlockOfATurn(worker, 'fourth', surface, surface)
      expect(current).toContain("Questions you're waiting on:")
      expect(current).toContain(`- ${two} to the person, asked just now`)

      // ⛔ Current by construction: a row its folds read, written past this store, is noticed as
      // the lists are asked for, though nothing told the store to forget them.
      theWindowLooks()
      aRowWrittenPastTheStore(worker)
      const afterExternalWrite = await composedEndOfTheCurrentLife(worker)
      const shownQuestions = [one, two].filter((id) => afterExternalWrite.includes(id))
      expect([0, 2]).toContain(shownQuestions.length)
      if (shownQuestions.length === 2)
        expect(afterExternalWrite).toContain("Questions you're waiting on:")
      else expect(afterExternalWrite).not.toContain('open with the person')
      expect(afterExternalWrite).not.toContain(TURN_BLOCK_WORDS.nobody)
    })

    it('⛔ the same for a conversation others route to: an asker that asks again drops what was held, and its question to a person is never the parent’s to answer', async () => {
      const { pm, worker, workerTools, piece } = await aWorkerBetweenTurns()
      // The giver was opened in the test's own window, and no turn of its own runs.
      const pmSurface = window
      /** A question to its giver reaches the giver as a turn of its own, which then ends. */
      const asksItsGiver = async (question: string): Promise<{ id: string; block: string }> => {
        const before = handedOver(pm).length
        const id = await asks(workerTools, piece, question, 'the-parent')
        await waitFor(() => handedOver(pm).length === before + 1, 'the question to reach its giver')
        const block = whatThisAppAdded(handedOver(pm).at(-1) ?? '')
        await finishAskAndItsReminder(pm, id, pmSurface)
        return { id, block }
      }
      const { id: forItsGiver } = await asksItsGiver('which branch?')
      const forThePerson = await asks(workerTools, piece, QUESTION_ONE)
      theWindowLooks()
      const held = await theBlockOfATurn(pm, 'how is it going?', pmSurface, pmSurface)
      expect(held).toContain('Waiting on you:')
      expect(held).toMatch(
        new RegExp(
          `- \\S.* asked you ${forItsGiver} just now\\. Answer it with answer_question\\.`,
        ),
      )
      // ⛔ The one its asker addressed to a person is the person's.
      expect(held).not.toContain(forThePerson)

      // The asker asks its giver again: its ledger grows.
      const { id: again, block: asItArrived } = await asksItsGiver('and which commit?')
      // Reconciliation has read the asker's ledger, so the arrival names both current questions.
      expect(asItArrived).toContain(forItsGiver)
      expect(asItArrived).toContain(again)
      expect(asItArrived).not.toContain(forThePerson)
      // ⛔ Inside a transaction, where no fold is kept, the block says what it says outside one.
      const prepared = await prepareEnd(pm)
      const cold = db.transaction(() => renderPreparedEnd(pm, prepared))()
      expect(cold).toContain(forItsGiver)
      expect(cold).toContain(again)
      expect(cold).not.toContain(forThePerson)
      const stale = await theBlockOfATurn(pm, 'and now?', pmSurface, pmSurface)
      expect(stale).toContain(forItsGiver)
      expect(stale).toContain(again)
      expect(stale).not.toContain(forThePerson)
      theWindowLooks()
      const current = await theBlockOfATurn(pm, 'and after a look?', pmSurface, pmSurface)
      expect(current).toContain(forItsGiver)
      expect(current).toContain(again)

      // ⛔ …and for the asker's ledger too: a row written past this store is read, and the one it
      // routes to is still told who waits on it.
      theWindowLooks()
      aRowWrittenPastTheStore(worker)
      const afterExternalWrite = await composedEndOfTheCurrentLife(pm)
      expect(afterExternalWrite).toContain(forItsGiver)
      expect(afterExternalWrite).toContain(again)

      // ⛔ A torn routing row in a ledger that routes nothing to it leaves the block standing.
      store.create({
        id: 'bystander',
        provider: 'claude',
        cwd: root,
        approvalMode: 'ask',
        profileId: 'bystander',
      })
      db.prepare(
        'INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at) VALUES(?,?,0,?,?,?,?)',
      ).run(
        'torn-routing',
        'bystander',
        store.nextOrdinal('bystander'),
        'request_routed',
        '{',
        tick(),
      )
      const besideATornRow = await composedEndOfTheCurrentLife(pm)
      expect(besideATornRow).toContain(forItsGiver)
      expect(besideATornRow).toContain(again)
    })

    it('keeps a known waiting notice beside the helper summary, and never claims empty in a cold block', async () => {
      const { pm, workerTools, piece } = await aWorkerBetweenTurns()
      const forThePerson = await asks(workerTools, piece, QUESTION_ONE)
      const before = handedOver(pm).length
      const forItsGiver = await asks(workerTools, piece, 'which branch?', 'the-parent')
      await waitFor(() => handedOver(pm).length === before + 1, 'the parent question to arrive')
      await finishAskAndItsReminder(pm, forItsGiver, window)
      // A row written past the store is read, even where reconciliation warmed the folds.
      const prepared = await prepareEnd(pm)
      aRowWrittenPastTheStore(pm)
      const cold = renderPreparedEnd(pm, prepared)
      expect(cold).not.toContain(TURN_BLOCK_WORDS.nobody)
      expect(cold).not.toContain(forThePerson)
      theWindowLooks()
      // The app-authored arrival already said this wait. A person's turn repeats current facts.
      const known = await theBlockOfATurn(pm, 'after the look', window, window)
      expect(known).toContain('Work you gave, still open:')
      expect(known).not.toContain('no change')
      expect(known).toContain('Waiting on you:')
      expect(known).toContain(forItsGiver)
      expect(known).not.toContain(forThePerson)
      // The only question this giver must answer belongs to its helper, not to the person.
      expect(known).toContain(TURN_BLOCK_WORDS.nobody)
    })

    it('names a giver by its conversation address and title without folding its ledger', async () => {
      const { worker, surface, pmTools } = await aWorkerBetweenTurns()
      await itsTurnEnds(worker, surface)
      // A conversation that owns no root — a give started it — and a give in the worker's ledger
      // that names it as its giver, for a piece the work table has no row of.
      await host.close(await personOpens('stranger'), window)
      const started = await callOn(pmTools, 'give_work', {
        to: 'new',
        conversation_title: 'another piece',
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'stranger',
        title: 'another piece',
        brief: 'something else',
      })
      expect(started.outcome, JSON.stringify(started)).toBe('ok')
      const stranger = started.agent as string
      await host.closeAll()
      const given = ledger(worker).find((event) => event.type === 'work_given')
      if (given === undefined || given.type !== 'work_given') throw new Error('no give is recorded')
      store.append(
        worker,
        store.nextOrdinal(worker),
        { ...given, piece: 'piece_the_table_lacks', label: 'W9.9', givenBy: stranger },
        tick(),
      )

      // Hold the independent startup scan while isolating the turn's naming read.
      host = buildHost(false, { afterFirstWindowLoad: new Promise<void>(() => {}) })
      await host.resumeSession(worker, surface)
      theWindowLooks()
      // The window's reads may keep the stranger's pieces; a row since leaves them out of date.
      store.append(stranger, store.nextOrdinal(stranger), { type: 'status', state: 'idle' }, tick())
      const piecesRead = (['piecesOwnedBy', 'openPiecesOf', 'workAnAskerShows'] as const).map(
        (read) => vi.spyOn(store, read),
      )
      const block = await theBlockOfATurn(worker, 'who waits on me?', surface, surface)
      expect(block).toContain(
        `- ${host.nameByItsWork(stranger)} gave you task W9.9 and is waiting for it.`,
      )
      // ⚑ Its real giver, which the table does place above its piece, is still named by its work.
      expect(block).toMatch(/- .+ gave you task W\S+ and is waiting for it/)
      // ⛔ No piece read was asked of the stranger's ledger for a name.
      for (const read of piecesRead) {
        expect(read.mock.calls.filter(([owner]) => owner === stranger)).toEqual([])
        read.mockRestore()
      }
    })

    it('⚑ every turn repeats current waits and shows new questions immediately', async () => {
      const { worker, surface, workerTools, piece } = await aWorkerBetweenTurns()
      const one = await asks(workerTools, piece, QUESTION_ONE)
      await itsTurnEnds(worker, surface)
      const anAppTurn = async (words: string): Promise<string> => {
        theWindowLooks()
        return theBlockOfATurn(worker, words, THE_APP_ITSELF, surface)
      }
      expect(await anAppTurn('one')).toContain(one)
      const second = await anAppTurn('two')
      expect(second).toContain(one)
      expect(second).toContain('Waiting on you')
      theWindowLooks()
      expect(await theBlockOfATurn(worker, 'three', surface, surface)).toContain(one)
      expect(await anAppTurn('four')).toContain(one)
      const later = await anAppTurn('five')
      expect(later).toContain(one)
      expect(later).toContain('Waiting on you')
      // ⚑ Changed: said at once.
      const before = handedOver(worker).length
      await host.send(worker, 'six', THE_APP_ITSELF)
      await waitFor(() => handedOver(worker).length === before + 1, 'its words to be handed over')
      const two = await asks(workerTools, piece, QUESTION_TWO)
      await itsTurnEnds(worker, surface)
      const changed = await anAppTurn('seven')
      expect(changed).toContain(two)
    })
  })
})
