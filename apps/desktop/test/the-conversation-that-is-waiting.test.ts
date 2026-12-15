import { TASK_WAITS } from './helpers/conversation-waits'
import { waitFor } from './lib/f093-host'
import { deferredRelease as deferred } from './helpers/test-timing'
import type { PieceRow, WhatAConversationIsWaitingOn } from '../src/shared/task-contracts'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SessionHandle } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/giver-notice-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { TASK_IS_OPEN } from '../src/shared/work-report-contracts'
import { whereTheWorkItHoldsStands } from '../src/shared/piece-called'
import {
  composeWhatEachPieceIsWaitingOn,
  theWaitAConversationIsIn,
} from '../src/shared/task-wait-vocabulary'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { fixtureProviderConfig, neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { callOn } from './helpers/call-tool'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { conversationList } from '../src/renderer/src/lib/conversation-list'
import { teamRoster, theirConversations } from '../src/renderer/src/lib/team-roster'

/**
 * 🔴 **621 · the conversation that is waiting, with no task to say so** — `EXT-014` §5 and
 * `HO-095` §5.1, the second of which arrived mid-dispatch and widened it from one wait to three.
 *
 * ## ⛔ The two observations, and they are ONE defect
 *
 * The header, avatar, and rail must distinguish waiting for the person’s decision from idle,
 * and distinguish waiting for a helper’s work from idle. The right pane’s knowledge of
 * given-out work must reach those state readings.
 *
 * 🔴 **Both times every fact was already folded.** ⛔ `WhatAConversationIsWaitingOn` has carried
 * `aPerson` and `aWorker` per CONVERSATION since `609`, and its own docblock says why — *"a
 * permission carries no task id and neither does a proposal, so every open task that conversation
 * holds reads it."* ⚠️ **The hole is the last four words.** The only PLACE the app could say it was
 * a task ROW, and {@link composeWhatEachTaskIsWaitingOn} is a `tasks.map`.
 *
 * ⛔ **A conversation a person started holds no task row at all** — `workBeingAssigned` mints one
 * only when `sessionSpeakingAs(by)` names an agent, which is `§3`'s first assertion — so the wait
 * had nothing to attach to and every agent-state surface read `idle`.
 *
 * ⚑ **D-016 · the tree** — work is given with `give_work`, and a conversation a person started owns
 * a ROOT, which is never a row (R1): it still holds no row, so §3's fact stands. ⚑ The waits are
 * keyed by PIECE now — `childrenOpen` holds the pieces with an open child, where `aWorker` was one
 * conversation-wide boolean — and the per-row composer is `composeWhatEachPieceIsWaitingOn`.
 *
 * ## ⚑ What this suite measures, and what it deliberately does not
 *
 * ⛔ **It measures the FACT and its door.** 🔴 **It measures nothing about a WORD on a screen**:
 * `waiting-on-a-worker` asks nobody for anything, so it is not a `Needing` and must not become the
 * `waiting` standing — which word each wait earns is the renderer's decision and is not made here.
 * ⚠️ **`HO-095` §5.1's *all three waits should reach every surface that shows an agent's state*
 * is half runtime and half renderer, and this is the runtime half.**
 */

/**
 * ⚑ **`421`'s proxy, and it is the ONLY way to stand inside the `closing` window** — `575` says so
 * in as many words, and §5 needs it because `runFinalize` deletes the slot: a conversation that
 * has FINISHED closing is absent from this read whether or not the gate is asked.
 *
 * ⛔ `put-the-hazard-on-the-path-the-code-walks` — without this, the population guard is a guard
 * no test can make fail.
 */
function holdingItsClose(handle: SessionHandle, gate: Promise<void>): SessionHandle {
  return new Proxy(handle, {
    get(target, property) {
      if (property === 'close') {
        return async (): Promise<void> => {
          await target.close()
          await gate
        }
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value
    },
  })
}

describe('621 · the conversation that is waiting', () => {
  let holdNextClose: Promise<void> | null = null
  const world = aToolWatchingWorld({
    prefix: '621',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    hostClass: RuntimeHost,
    // ⚑ **One launch at a time may have its close held** — see {@link holdingItsClose}.
    decorateStart: (handle) => {
      const gate = holdNextClose
      holdNextClose = null
      return gate === null ? handle : holdingItsClose(handle, gate)
    },
  })
  const { personOpens, theToolsetJustHandedOut, ledger, tick, clearTheCard } = world

  beforeEach(() => {
    holdNextClose = null
  })

  /** The worker, claimed from `surface`, parked on its permission card. */
  const parksOnItsCard = async (worker: string, surface: RecordingSink): Promise<void> => {
    world.host.claimSession(worker, surface)
    await waitFor(
      () => ledger(worker).some((event) => event.type === 'permission_request'),
      'the worker to park on its card',
    )
  }

  /** Its card answered, and the piece it holds stalled because its turn ended. */
  const itsTurnEnds = async (
    worker: string,
    piece: string,
    surface: RecordingSink,
  ): Promise<void> => {
    await clearTheCard(worker, surface)
    await waitFor(
      () =>
        world.store.piecesOwnedBy(worker).find((one) => one.piece === piece)?.state === 'stalled',
      'the worker’s turn to end',
    )
  }

  /**
   * ⚑ **D-017 · R19 — a PM a person opened has no parent, so a card its own turn parks on is a
   * PERSON's**, routed as one: while it is open the PM reads `waiting-on-a-person`, which says
   * nothing about the worker. ⚠️ Every turn the double runs parks on a card, and something the PM is
   * told (a stall notice, a reply) opens one — so this answers each new card of the PM's in turn,
   * until it has seen `cards` of them, and waits for the turn that card was holding to end.
   */
  const thePmClearsItsOwnCards = async (pm: string, cards: number): Promise<void> => {
    const cardsIn = (): number =>
      ledger(pm).filter((event) => event.type === 'permission_request').length
    const turnsIn = (): number => ledger(pm).filter((event) => event.type === 'turn').length
    await waitFor(() => cardsIn() >= cards, `the PM's card number ${String(cards)}`)
    const turns = turnsIn()
    await clearTheCard(pm, world.window)
    await waitFor(() => turnsIn() > turns, 'the PM’s turn to end')
  }

  /** ⚑ A row the composition can be handed, with every field spelled so nothing is inherited. */
  const rowFor = (state: PieceRow['state'], holder = 'sess_w', piece = 'work_1'): PieceRow => ({
    piece,
    label: 'W1.1',
    parent: 'work_root',
    title: 'work',
    brief: 'work',
    giver: 'sess_pm',
    owner: holder,
    givenAt: 10,
    messageId: null,
    state,
    endedAt: TASK_IS_OPEN[state] ? null : 20,
    endedBy: null,
    outcome: state === 'answered' ? 'done' : null,
    stalledBecause: state === 'stalled' ? 'turn_ended' : null,
    stalledAt: state === 'stalled' ? 15 : null,
    stalledBy: null,
    questionLostAtRestart: false,
    resources: [],
    summary: null,
    answerReachedNobody: false,
    needsUserAction: false,
    statusLine: null,
  })

  const outstanding = (
    over: Partial<WhatAConversationIsWaitingOn> = {},
  ): WhatAConversationIsWaitingOn => ({
    answers: new Set<string>(),
    aPerson: false,
    childrenOpen: new Set<string>(),
    ...over,
  })

  /** ⚑ **D-016** — a child given under `work_1` is still open: the worker arm, keyed by piece. */
  const aChildOpen = { childrenOpen: new Set(['work_1']) }

  const waitOf = (conversation: string): string | null | undefined =>
    world.host
      .whatEachConversationIsWaitingOn()
      .conversations.find((row) => row.conversation === conversation)?.waiting

  // ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * 🔴 **§1 · one precedence, spelled once — because there are two readers of it now.**
   */
  describe('§1 · the precedence is held in ONE place', () => {
    it('⚑ the two readers give the SAME answer wherever they ask the same question', () => {
      // ⛔ **Tested where the two DIVERGE as well as where they agree** (standing rule 3). The
      // first arm is the only one that differs, so it is asked both ways over one source.
      const theAnswer = outstanding({ answers: new Set(['work_1']) })
      expect(theWaitAConversationIsIn(theAnswer)).toBe('waiting-on-an-answer')
      expect(composeWhatEachPieceIsWaitingOn([rowFor('working')], () => theAnswer)[0]?.state).toBe(
        'waiting-on-an-answer',
      )
      // 🔴 **THE DIVERGENCE**: the same source, asked about a DIFFERENT row. ⛔ The row is not the
      // one with the question, so its own state is untouched — and the CONVERSATION is still
      // waiting on an answer, which is the fact no row could carry.
      const other = composeWhatEachPieceIsWaitingOn(
        [rowFor('working', 'sess_w', 'work_2')],
        () => theAnswer,
      )[0]
      expect(other?.state).toBe('working')
      expect(theWaitAConversationIsIn(theAnswer)).toBe('waiting-on-an-answer')
    })
  })

  /**
   * 🔴 **§2 · the three waits, about the CONVERSATION, from the facts `609` already folds.**
   */
  describe('§2 · every wait a conversation can be in', () => {
    it('⛔ each of the three, and the precedence between them', () => {
      expect(theWaitAConversationIsIn(outstanding({ answers: new Set(['work_1']) }))).toBe(
        'waiting-on-an-answer',
      )
      expect(theWaitAConversationIsIn(outstanding({ aPerson: true }))).toBe('waiting-on-a-person')
      expect(theWaitAConversationIsIn(outstanding(aChildOpen))).toBe('waiting-on-a-worker')
      // ⚑ **The precedence, measured where the readings DIVERGE** — with two true, the word is the
      // one somebody can act on. ⛔ A source with only one arm set could never tell an ordering
      // from an accident.
      expect(theWaitAConversationIsIn(outstanding({ aPerson: true, ...aChildOpen }))).toBe(
        'waiting-on-a-person',
      )
      expect(
        theWaitAConversationIsIn(
          outstanding({ answers: new Set(['work_1']), aPerson: true, ...aChildOpen }),
        ),
      ).toBe('waiting-on-an-answer')
      // ⛔ **THE CONTROL WHERE THE FACT IS ABSENT** (`621` §4.2, and
      // `a-line-no-mutation-can-kill-is-not-carrying-its-rule`): a word nothing produces passes
      // every exhaustive check while measuring nothing, so the empty source is asserted too.
      expect(theWaitAConversationIsIn(outstanding())).toBeNull()
      // ⚑ **And the answer is always a member of the family** — no fourth word was invented here.
      for (const source of [
        outstanding({ answers: new Set(['work_1']) }),
        outstanding({ aPerson: true }),
        outstanding(aChildOpen),
      ]) {
        expect([...TASK_WAITS]).toContain(theWaitAConversationIsIn(source))
      }
    })
  })

  /**
   * §3 · Drive the conversation started by the person, its given-out work, and the missing
   * task row end to end.
   */
  describe('§3 · a conversation with NO task of its own', () => {
    it('shows the same worker wait on the Team profile card and its conversation shelf', async () => {
      const seeded = await personOpens('worker')
      await world.host.close(seeded, world.window)
      const pm = await personOpens(DEFAULT_PROFILE_ID)
      const tools = theToolsetJustHandedOut()
      await world.host.send(pm, 'Prepare the fictional checklist', world.window)
      await thePmClearsItsOwnCards(pm, 1)
      await waitFor(
        () =>
          world.host.whatIsBeingDone().conversations.find((row) => row.conversation === pm)
            ?.status === 'idle',
        'the giver to become idle',
      )
      expect(waitOf(pm)).toBeNull()
      const given = await callOn(tools, 'give_work', {
        to: 'new',
        conversation_title: 'Count tiles',
        definition_of_done: 'The tile count is recorded.',
        profile: 'worker',
        title: 'Count tiles',
        brief: 'Count the fictional tiles.',
      })
      expect(given.outcome).toBe('ok')

      const listed = conversationList({
        resumable: world.host.resumableSessions(),
        unresumable: world.host.unresumableSessions(),
      })
      expect(listed.find((row) => row.sessionId === pm)?.state.is).toBe('waiting-on-a-worker')
      const shelf = theirConversations(listed, DEFAULT_PROFILE_ID, new Set([pm]))
      expect(shelf?.find((row) => row.conversation === pm)?.standing).toBe('elsewhere')
      const beingDone = world.host.whatIsBeingDone()
      const team = teamRoster({
        source: world.host.agentIdentities(),
        beingDone,
        listed,
        now: beingDone.readAt,
        filter: 'all',
        query: '',
      })
      const card = team?.members.find((member) => member.identity.slug === DEFAULT_PROFILE_ID)
      expect(card?.doing).toEqual({ it: 'one-conversation', standing: 'elsewhere' })
    })

    it('🔴 it gave out work, it holds no task row, and it reports `waiting-on-a-worker`', async () => {
      const seeded = await personOpens('worker')
      await world.host.close(seeded, world.window)
      const pm = await personOpens(DEFAULT_PROFILE_ID)
      const tools = theToolsetJustHandedOut()

      // ⛔ **THE BEFORE, measured rather than assumed** — with nothing handed out, this
      // conversation is waiting on nothing at all. ⚑ It is the control that makes the AFTER a
      // measurement (`a-positive-assertion-must-differ-from-the-default`).
      expect(waitOf(pm)).toBeNull()

      // ⚑ **D-016 · the give** — it starts Ada's conversation, and its brief is her first turn.
      const given = await callOn(tools, 'give_work', {
        to: 'new',
        conversation_title: 'the thing',
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'worker',
        title: 'the thing',
        brief: 'do the thing',
      })
      expect(given.outcome, JSON.stringify(given)).toBe('ok')

      // 🔴 **THE PM's SIDE OF `HO-095` §5.1, and the half nothing could say.** ⛔ A conversation a
      // PERSON started holds no task row — ⚑ since D-016 it owns a ROOT, and a root is never a row
      // (R1) — so there is nowhere to write the wait on a row.
      expect(world.store.rootOf(pm)?.parent).toBeNull()
      expect(world.store.piecesOwnedBy(pm)).toEqual([])
      expect(
        composeWhatEachPieceIsWaitingOn(world.store.piecesOwnedBy(pm), () => outstanding()),
      ).toEqual([])
      // ⚑ **…and the fact was there the whole time.** The piece it gave is what says so.
      expect(world.store.piecesGivenBy(pm).some((one) => TASK_IS_OPEN[one.state])).toBe(true)
      expect(waitOf(pm)).toBe('waiting-on-a-worker')
    })
  })

  /**
   * 🔴 **§4 · `621` §5.2's control — the task-level read is UNTOUCHED.**
   */
  describe('§4 · what a conversation WITH a task reads has not moved', () => {
    it('⛔ every row the fold produces is exactly what it produced before', () => {
      // ⚑ **The fold is the thing `HO-091` §1 ruled on and it must not have moved an inch.** ⛔ The
      // three waits, the null case, the closed-row case and the stall-field clearing, all over one
      // source — which is the whole of what `609` pinned and what `621` may not change.
      const source = outstanding({ answers: new Set(['work_1']), aPerson: true, ...aChildOpen })
      const rows = composeWhatEachPieceIsWaitingOn(
        [rowFor('working', 'sess_w', 'work_1'), rowFor('stalled', 'sess_w', 'work_2')],
        () => source,
      )
      expect(rows.map((one) => one.state)).toEqual(['waiting-on-an-answer', 'waiting-on-a-person'])
      // ⛔ **The stall fields are still CLEARED**, which four readers depend on by construction.
      expect(rows[1]?.stalledBecause).toBeNull()
      expect(rows[1]?.stalledAt).toBeNull()
      // ⚑ **A CLOSED row is still never touched** — a question outlives the work it was about.
      expect(composeWhatEachPieceIsWaitingOn([rowFor('answered')], () => source)[0]?.state).toBe(
        'answered',
      )
      // 🔴 **And a row whose conversation is waiting on NOTHING keeps its own word.**
      expect(
        composeWhatEachPieceIsWaitingOn([rowFor('stalled')], () => outstanding())[0]
          ?.stalledBecause,
      ).toBe('turn_ended')
    })

    it('⚑ END TO END: a conversation that holds work still reads exactly as it did', async () => {
      const seeded = await personOpens('worker')
      await world.host.close(seeded, world.window)
      const pm = await personOpens(DEFAULT_PROFILE_ID)
      const tools = theToolsetJustHandedOut()
      const given = await callOn(tools, 'give_work', {
        to: 'new',
        conversation_title: 'the work',
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'worker',
        title: 'the work',
        brief: 'do it',
      })
      const worker = given.agent as string
      const mine = world.store.piecesOwnedBy(worker).find((one) => TASK_IS_OPEN[one.state])
      if (mine === undefined) throw new Error('the give never opened a piece')

      const surface = new RecordingSink('webContents:9')
      await parksOnItsCard(worker, surface)
      await itsTurnEnds(worker, mine.piece, surface)
      // ⚑ **D-017 · R19** — the stall notice opened a turn in the PM, parked on a card that is a
      // person's; cleared, so the PM's wait is about its worker again.
      await thePmClearsItsOwnCards(pm, 1)
      // ⛔ **THE ROW is untouched by this dispatch**: nothing is driving the work and the row says
      // so, with its cause, exactly as it did before `621`.
      const row = world.host.pieceBoard(pm).gave.find((one) => one.piece === mine.piece)
      expect(row?.state).toBe('stalled')
      expect(row?.stalledBecause).toBe('turn_ended')
      // 🔴 **AND THE TWO QUESTIONS ARE NOT CONFLATED** (`621` §4.4). ⚑ The worker's own row is
      // `stalled` and the worker's CONVERSATION is waiting on nothing; the PM's conversation is
      // waiting on a worker while holding no row at all. ⚠️ **One field would have had to say
      // both, and two fields say one thing each.**
      expect(waitOf(worker)).toBeNull()
      expect(waitOf(pm)).toBe('waiting-on-a-worker')
    })
  })

  /**
   * 🔴 **§5 · the door — the population, the moment, and what it is not.**
   */
  describe('§5 · the read', () => {
    it('⛔ COMPLETE over the running population, and a conversation it is not running is absent', async () => {
      const first = await personOpens(DEFAULT_PROFILE_ID)
      const second = await personOpens(DEFAULT_PROFILE_ID)
      const reading = world.host.whatEachConversationIsWaitingOn()
      // ⚑ **Every running conversation appears, `waiting: null` included** — an absence has to be
      // readable, which is `WhatIsBeingDone.conversations`' own argument.
      expect(reading.conversations.map((one) => one.conversation).sort()).toEqual(
        [first, second].sort(),
      )
      for (const one of reading.conversations) {
        // ⚑ **D-006 · and where the work it holds stands**, beside the wait. ⚑ **D-036 moved one
        // fact onto the row**: who holds the open work it gave (`waitingOnTheWorkOf`), named by the
        // host as it names the one it waits on for an answer — so the window draws the one state's
        // *waiting on <name>* and works out none of it.
        expect(Object.keys(one).sort()).toEqual([
          'conversation',
          'identity',
          'needsYou',
          'stoppedWork',
          'waiting',
          'waitingOnTheAnswerOf',
          'waitingOnTheAnswerSince',
          'waitingOnTheWorkOf',
          'waitingOnTheWorkSince',
          'work',
        ])
        expect(one.identity).toBe(DEFAULT_PROFILE_ID)
        // ⛔ **Present and EMPTY, never absent**: neither conversation gave any work, and an absent
        // field is *not read* (`ConversationWaiting.waitingOnTheWorkOf`, `.stoppedWork`).
        expect(one.waitingOnTheWorkOf).toEqual([])
        expect(one.stoppedWork).toEqual([])
      }
      // ⛔ **The moment is stamped**, and it is the app's wall clock rather than the injected one —
      // `WhatIsBeingDone.readAt`'s rule, which this read inherits.
      expect(reading.readAt).toBeGreaterThan(1_600_000_000_000)

      // 🔴 **A conversation this app is not running is ABSENT**, which is `runningStateOf`'s
      // decision asked rather than re-derived — so a wait can never appear beside a band drawing
      // *this app is not running it*.
      await world.host.close(second, world.window)
      expect(
        world.host.whatEachConversationIsWaitingOn().conversations.map((one) => one.conversation),
      ).toEqual([first])
    })

    it('⛔ a slot in `closing` is OUT of the reading, while its session and its slot still exist', async () => {
      // 🔴 **THE ARM THAT MAKES THE GUARD LOAD-BEARING**, and `575` names it: `runFinalize` deletes
      // the slot, so a conversation that has FINISHED closing is absent whether or not anything is
      // asked. ⛔ `put-the-hazard-on-the-path-the-code-walks` — this is the only window in which the
      // slot is in the map AND the app is not running it, and without standing inside it the
      // population gate is a guard no test can make fail.
      const staying = await personOpens(DEFAULT_PROFILE_ID)
      const gate = deferred()
      holdNextClose = gate.promise
      const leaving = await personOpens(DEFAULT_PROFILE_ID)
      expect(
        world.host
          .whatEachConversationIsWaitingOn()
          .conversations.map((one) => one.conversation)
          .sort(),
      ).toEqual([staying, leaving].sort())

      const closing = world.host.close(leaving, world.window)
      // ⚑ **D-016 · read off the window's one list**, whose rows carry the same `runningStateOf`
      // the project's list did before projects went.
      await waitFor(
        () =>
          world.host.resumableSessions().find((row) => row.sessionId === leaving)?.running ===
          'not-running',
        'the slot to enter its teardown',
      )
      // ⛔ **The band already says this app is not running it**, so a wait here would be two
      // surfaces disagreeing about one question inside one window (`304`).
      expect(
        world.host.whatEachConversationIsWaitingOn().conversations.map((one) => one.conversation),
      ).toEqual([staying])
      gate.release()
      await closing
    })
  })

  /**
   * 🔴 **§6 · the cost, COUNTED rather than timed** — it runs on a clock, so `621` owes a
   * measurement (standing rule 29, size M).
   *
   * ⛔ **Not a wall-clock bound.** `a-wall-clock-bound-in-a-test-reports-the-machine`, and standing
   * rule 22: a number in milliseconds is a claim about the machine unless the test controls it.
   * ⚑ **What this counts is STORE CALLS**, which is the thing the poll actually spends and the
   * thing a future edit could multiply without anybody noticing.
   */
  describe('§6 · what one reading costs', () => {
    it('⛔ THREE narrow reads per conversation, and the memo is what keeps it three', async () => {
      const counts = new Map<string, number>()
      const counting = new Proxy(world.store, {
        get(target, key: string | symbol) {
          const value = Reflect.get(target, key) as unknown
          if (typeof value !== 'function' || typeof key !== 'string') return value
          return (...args: unknown[]): unknown => {
            counts.set(key, (counts.get(key) ?? 0) + 1)
            return (value as (...a: unknown[]) => unknown).apply(target, args)
          }
        },
      }) as SessionStore
      let madeIds = 0
      const counted = new RuntimeHost({
        store: counting,
        ...neutralHostDeps(() => world.userData),
        createRuntime: (provider: Provider) =>
          new ToolWatchingResumeRuntime(provider, world.handed, world.issued),
        prepareProviderHome: (provider: Provider, profileId?: string) => {
          const home = join(world.userData, 'provider-homes', profileId ?? 'default', provider)
          mkdirSync(home, { recursive: true })
          return home
        },
        providerHomePath: (provider: Provider) => join(world.userData, 'provider-homes', provider),
        resolveCwd: (sessionId, requested) =>
          resolveSessionCwd(world.userData, sessionId, requested),
        newSessionId: () => `sess_c${++madeIds}`,
        now: tick,
        readProviderConfig: fixtureProviderConfig,
      })
      world.hosts.push(counted)
      const living: string[] = []
      for (let made = 0; made < 3; made++) {
        const { sessionId } = await counted.createSession(
          {
            provider: 'claude',
            profileId: DEFAULT_PROFILE_ID,
            approvalMode: 'ask',
            cwd: world.root,
          },
          world.window,
        )
        living.push(sessionId)
      }
      counts.clear()
      const reading = counted.whatEachConversationIsWaitingOn()
      expect(reading.conversations).toHaveLength(3)
      // ⛔ **The three `oneWaitReadPerAnswer` takes, each exactly ONCE per conversation.** ⚑ Named
      // one by one rather than totalled: a total goes green on a read that moved into another.
      // ⚠️ **D-016 took the fourth, `proposalsOf`, with proposals and the store's statement.**
      // ⚑ **D-016 · the third is `piecesGivenBy`**, the pieces each gave that are still open.
      for (const read of ['routedRequestsOf', 'questionsRaisedIn', 'piecesGivenBy']) {
        expect(counts.get(read), `${read} is no longer one read per conversation`).toBe(3)
      }
      // ⚑ **D-006 · and ONE `piecesOwnedBy` per conversation**, for where the work it holds stands
      // — a fourth read, priced here: its narrow statement matches no row for a conversation never
      // given work, which is every conversation in this test (each owns a root, never a row).
      expect(
        counts.get('piecesOwnedBy'),
        'piecesOwnedBy is no longer one read per conversation',
      ).toBe(3)
      // 🔴 **THE MEMO, measured where it MATTERS**: asked twice inside one answer, a conversation
      // still costs one set of reads — which is what `oneWaitReadPerAnswer` exists for and what a
      // memo built per row would silently lose.
      expect(counts.get('routedRequestsOf')).toBe(living.length)
    })
  })

  /**
   * 🔴 **§7 · D-006 · F018 — where the work a conversation HOLDS stands.**
   *
   * A giver and two helpers can all read `idle` while their task is `answered · done`. The
   * rail’s polled reading carries both each conversation’s wait and the state of the work it
   * was given, distinguishing finished work from being stuck.
   */
  describe('§7 · D-006 · where the work a conversation holds stands', () => {
    const workOf = (conversation: string): unknown =>
      world.host
        .whatEachConversationIsWaitingOn()
        .conversations.find((row) => row.conversation === conversation)?.work

    it('⚑ the derivation: open work speaks first, then the work that ended LAST', () => {
      expect(whereTheWorkItHoldsStands([])).toBeNull()
      expect(whereTheWorkItHoldsStands([rowFor('stalled')])).toEqual({ state: 'stalled' })
      // ⛔ Open work a turn drives or a wait holds says nothing here: the turn or the wait does.
      for (const state of ['working', 'waiting', ...TASK_WAITS] as const) {
        expect(whereTheWorkItHoldsStands([rowFor(state)]), state).toBeNull()
      }
      // ⚑ A stall among other open work is said, and finished work beside it does not hide it.
      expect(
        whereTheWorkItHoldsStands([
          rowFor('answered', 'sess_w', 'work_1'),
          rowFor('working', 'sess_w', 'work_2'),
          rowFor('stalled', 'sess_w', 'work_3'),
        ]),
      ).toEqual({ state: 'stalled' })
      // ⛔ …and open work nobody calls stalled hides the finished work: *answered* would be false.
      expect(
        whereTheWorkItHoldsStands([rowFor('answered'), rowFor('working', 'sess_w', 'work_2')]),
      ).toBeNull()
      // ⚑ Nothing open: the work that ended last, by its ending and not by its place in the list.
      expect(whereTheWorkItHoldsStands([rowFor('answered')])).toEqual({
        state: 'answered',
        outcome: 'done',
      })
      const blockedLater: PieceRow = {
        ...rowFor('answered', 'sess_w', 'work_2'),
        endedAt: 30,
        outcome: 'blocked',
      }
      expect(whereTheWorkItHoldsStands([blockedLater, rowFor('withdrawn')])).toEqual({
        state: 'answered',
        outcome: 'blocked',
      })
      // ⛔ Taken back last: it holds nothing, which is what *idle* already says.
      const takenBackLater: PieceRow = { ...rowFor('withdrawn', 'sess_w', 'work_2'), endedAt: 30 }
      expect(whereTheWorkItHoldsStands([rowFor('answered'), takenBackLater])).toBeNull()
    })

    it('🔴 END TO END: a worker whose turn ended holding its work reads stalled, and after its reply, answered', async () => {
      const seeded = await personOpens('worker')
      await world.host.close(seeded, world.window)
      const pm = await personOpens(DEFAULT_PROFILE_ID)
      const tools = theToolsetJustHandedOut()
      // ⚑ **D-016 · the give starts the worker, and its brief is the worker's first turn** — so
      // there is no *before* in which it holds nothing: from here its turn is on the work.
      const given = await callOn(tools, 'give_work', {
        to: 'new',
        conversation_title: 'the report',
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'worker',
        title: 'the report',
        brief: 'write it',
      })
      const worker = given.agent as string
      const workersTools = theToolsetJustHandedOut()
      const mine = world.store.piecesOwnedBy(worker).find((one) => TASK_IS_OPEN[one.state])
      if (mine === undefined) throw new Error('the give never opened a piece')

      const surface = new RecordingSink('webContents:9')
      await parksOnItsCard(worker, surface)
      // ⚑ While its turn is on the work (parked on a card), the wait speaks and the work does not.
      expect(waitOf(worker)).toBe('waiting-on-a-person')
      expect(workOf(worker)).toBeNull()

      await itsTurnEnds(worker, mine.piece, surface)
      // ⚑ **D-017 · R19** — the stall notice opened a turn in the PM, parked on a card that is a
      // person's; cleared, so the PM's wait is about its worker again.
      await thePmClearsItsOwnCards(pm, 1)
      // 🔴 **The stuck agent of F018**: idle, waiting on nothing, and its work not driven.
      expect(waitOf(worker)).toBeNull()
      expect(workOf(worker)).toEqual({ state: 'stalled' })
      // ⛔ **The PM holds no work of its own** — only its root, which is never a row (D-016 · R1):
      // its wait speaks, and nothing is said about work.
      expect(waitOf(pm)).toBe('waiting-on-a-worker')
      expect(workOf(pm)).toBeNull()

      const replied = await callOn(workersTools, 'reply_to_parent', {
        piece: mine.label,
        outcome: 'done',
        summary: 'the report is written',
      })
      expect(replied.outcome, JSON.stringify(replied)).toBe('ok')
      // 🔴 **The finished agent of F018**: idle too, and now it says its work is answered.
      expect(waitOf(worker)).toBeNull()
      expect(workOf(worker)).toEqual({ state: 'answered', outcome: 'done' })
      expect(waitOf(pm)).not.toBe('waiting-on-a-worker')
      // ⚑ **D-017 · R19** — the reply opened a turn in the PM too; once its card is cleared, the PM
      // waits on nothing at all.
      await thePmClearsItsOwnCards(pm, 2)
      expect(waitOf(pm)).toBeNull()
    })
  })
})
