import { callOn } from './helpers/call-tool'
import { settle } from './helpers/test-timing'
import { heldTurnHostFixture, type TurnEnds } from './lib/held-turn-provider'
import { givePagesAndWaitForStall } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import type { AgentState } from '../src/shared/agent-state-contracts'
import type { PieceRow } from '../src/shared/task-contracts'
import { waitsOnWhoWrote } from '../src/shared/tasks'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentToolset } from '@brobot2/runtime'
import { type AppDatabase } from '../src/main/db/connection'
import type { SessionStore } from '../src/main/db/session-store'
import { rowsUnreadOnce } from '../src/main/db/rows-unread'
import { giverStallNotices, RuntimeHost, THE_APP_ITSELF } from './helpers/giver-notice-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeStatesMessage } from '../src/shared/runtime-ipc'
import { RecordingSink, fixtureTurnCounts } from './lib/host-fixture'

/** Task waits, held messages and fold freshness stay independent of reply attention. */

/** A delay no other timer in the host uses, and no test waits out: nothing is stopped for idling. */
const IDLE = 7_654_321
const WROTE = 'waiting-on-the-person-who-wrote'

/** A tool call left running while the test goes on, settled either way so nothing is unhandled. */
type Settled = { readonly answer: Record<string, unknown> } | { readonly error: unknown }

describe('answered work preserves task state without reply attention — more cases', () => {
  let root: string
  let cleanUp: () => Promise<void>
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let turnEnds: TurnEnds
  let window: RecordingSink
  /** Every message the host pushed on `runtime:states`, in order. */
  let pushed: RuntimeStatesMessage[]
  let tick: () => number
  /** The live piece fold, narrowed to the pieces waiting on whoever wrote. */
  const wrote = (owner: string, unread?: ReturnType<typeof rowsUnreadOnce>) =>
    store.piecesOwnedBy(owner, unread).filter(waitsOnWhoWrote)

  beforeEach(() => {
    ;({ root, db, store, host, turnEnds, window, pushed, tick, cleanUp } = heldTurnHostFixture(
      'brobot2-f097-more',
      IDLE,
    ))
  })

  afterEach(async () => {
    turnEnds.held = null
    await cleanUp()
  })

  const { turnsIn, userTurnsIn } = fixtureTurnCounts(() => store)
  const stallNoticesIn = (sessionId: string): string[] => giverStallNotices(store, sessionId)

  /** ⚑ A call whose answer may wait on a held turn: started now, read at the end. */
  const leftRunning = (call: Promise<Record<string, unknown>>): Promise<Settled> =>
    call.then(
      (answer): Settled => ({ answer }),
      (error: unknown): Settled => ({ error }),
    )

  const stateOf = (id: string): AgentState | undefined =>
    host.agentCard(id, THE_APP_ITSELF, id)?.state
  const lastSaid = (id: string): AgentState | undefined =>
    pushed
      .flatMap((message) => message.moved)
      .filter((one) => one.conversation === id)
      .map((one) => one.state)
      .at(-1)
  const needsYouOnItsPlate = (id: string): boolean | undefined =>
    host.whatEachConversationIsWaitingOn().conversations.find((one) => one.conversation === id)
      ?.needsYou
  const pieceOf = (owner: string, piece: string): PieceRow | undefined =>
    store.piecesOwnedBy(owner).find((one) => one.piece === piece)
  const labelled = (owner: string, label: string): PieceRow | undefined =>
    store.piecesOwnedBy(owner).find((one) => one.label === label)

  const holdTheTurnEnds = (): void => {
    turnEnds.held = new Promise((resolve) => {
      turnEnds.release = resolve
    })
  }
  const letTheTurnEndsGo = (): void => {
    turnEnds.held = null
    turnEnds.release()
  }

  /** ⚑ BroBot gives W1.1 to a new worker, minted Ada; the brief's turn ends with it open. */
  const aGiverAndItsHelper = () =>
    givePagesAndWaitForStall({ host, root, window }, settle, stallNoticesIn, turnsIn)

  /** ⚑ A person writes to a helper through the window, and its turn runs to its end. */
  const aPersonWritesTo = async (helper: string, text: string): Promise<void> => {
    host.claimSession(helper, window)
    const turns = turnsIn(helper)
    await host.send(helper, text, window)
    await waitFor(() => turnsIn(helper) > turns, 'the turn the person opened to end')
    await settle()
  }

  /** ⚑ Ada waits on the person who wrote to her, and every reading says so. */
  const adaWaitsOnThePerson = async (): Promise<{
    brobot: string
    brobotTools: AgentToolset
    ada: string
    piece: string
  }> => {
    const gave = await aGiverAndItsHelper()
    await aPersonWritesTo(gave.ada, 'is it done?')
    expect(pieceOf(gave.ada, gave.piece)?.state).toBe(WROTE)
    expect(stateOf(gave.ada)).toEqual({ is: 'idle' })
    expect(lastSaid(gave.ada)).toEqual({ is: 'idle' })
    return gave
  }

  describe('§1 · a holder that handed part of the piece out waits on that worker', () => {
    it('🔴 not needs you, not listed, not counted — while the fold’s own row still says the person wrote', async () => {
      const { ada, piece } = await adaWaitsOnThePerson()
      // ⚑ THE CONTROL — before the give, the task is open without a person request.
      expect(host.waitingOnWhoWroteForAPerson().rows).toEqual([])
      expect(host.readWorkspace().needsYou).toEqual({ counted: 'in-full', count: 0 })
      expect(needsYouOnItsPlate(ada)).toBe(false)

      // Ada gives a part of W1.1 to a new agent. Its brief's turn is held, so W1.1.1 stays open
      // (`working`) and nobody is told anything that would run Ada again.
      holdTheTurnEnds()
      await callOn(agentToolsFor(host, ada), 'create_agent', { profile_slug: 'tester' })
      const giving = leftRunning(
        callOn(agentToolsFor(host, ada), 'give_work', {
          definition_of_done: 'The requested result and its checks are recorded.',
          profile: 'tester',
          to: 'new',
          conversation_title: 'Wire the routes',
          under: 'W1.1',
          title: 'Wire the routes',
          brief: 'wire the routes',
        }),
      )
      await waitFor(
        () =>
          store.piecesGivenBy(ada).some((one) => one.label === 'W1.1.1' && one.state === 'working'),
        'the part Ada gave out to be open',
      )
      await settle()

      // ⚑ The premise: the fold of Ada's own ledger is untouched — W1.1 still waits on the person.
      expect(pieceOf(ada, piece)?.state).toBe(WROTE)
      // ⛔ The host's reading composes: Ada waits on the worker holding W1.1.1 — read fresh, on her
      // plate, and as pushed to the windows. (Skipping the composition in
      // `aPieceItHoldsWaitsOnWhoWrote` makes all three say needs you.)
      expect(stateOf(ada)?.is).toBe('waiting-on-a-worker')
      expect(needsYouOnItsPlate(ada)).toBe(false)
      expect(lastSaid(ada)?.is).toBe('waiting-on-a-worker')
      // Handing out work also creates no person request.
      expect(host.waitingOnWhoWroteForAPerson().rows).toEqual([])
      expect(store.piecesWaitingOnWhoWrote().rows).toEqual([])
      expect(host.readWorkspace().needsYou).toEqual({ counted: 'in-full', count: 0 })

      letTheTurnEndsGo()
      expect(await giving).toMatchObject({ answer: { outcome: 'ok', label: 'W1.1.1' } })
    })
  })

  describe('§2 · the rows that move what the windows were told, with no other row behind them', () => {
    it('⛔ a person’s reply held while the agent is busy, then taken back: the task wait returns while the agent stays active', async () => {
      const { brobotTools, ada, piece } = await adaWaitsOnThePerson()
      const first = pieceOf(ada, piece)?.answeredAPersonAt
      expect(typeof first).toBe('number')

      // BroBot gives Ada W1.2; its brief names only W1.2, and its turn's end is held — so Ada is busy
      // while W1.1 still waits on the person.
      holdTheTurnEnds()
      const said = userTurnsIn(ada)
      const giving = leftRunning(
        callOn(brobotTools, 'give_work', {
          to: ada,
          definition_of_done: 'The requested result and its checks are recorded.',
          profile: 'worker',
          title: 'Write the tests',
          brief: 'write the tests',
        }),
      )
      await waitFor(
        () => userTurnsIn(ada) > said && labelled(ada, 'W1.2')?.state === 'working',
        'W1.2’s brief to open Ada’s turn',
      )
      await settle()
      // ⚑ The premise: busy, with W1.1 still in its existing task state.
      expect(pieceOf(ada, piece)?.state).toBe(WROTE)
      expect(stateOf(ada)).toEqual({ is: 'active' })

      // The person replies while Ada is busy: the words are held, and W1.1 is driven by them.
      const queued = await host.queueMessage(ada, 'use postgres', window)
      if (queued.outcome !== 'queued') throw new Error('the premise: the reply was not held')
      await settle()
      expect(pieceOf(ada, piece)?.state).toBe('working')
      // ⚑ THE CONTROL — the hold is pushed: the windows stop saying needs you.
      expect(stateOf(ada)).toEqual({ is: 'active' })
      expect(lastSaid(ada)).toEqual({ is: 'active' })

      // ⛔ The person takes the reply back. The only row written is `message_unqueued`, and the turn
      // is still held, so nothing else can mark Ada.
      await host.cancelQueuedMessage(ada, queued.messageId, window)
      await settle()
      expect(pieceOf(ada, piece)?.state).toBe(WROTE)
      expect(pieceOf(ada, piece)?.answeredAPersonAt).toBe(first)
      expect(stateOf(ada)).toEqual({ is: 'active' })
      // 🔴 Taking back the message restores task state, without creating a person request.
      expect(lastSaid(ada)).toEqual({ is: 'active' })

      letTheTurnEndsGo()
      expect(await giving).toMatchObject({ answer: { outcome: 'ok', label: 'W1.2', agent: ada } })
    })

    it('⛔ the holder’s own reply ends the piece: the windows stop saying needs you, by the reply alone', async () => {
      const { ada, piece } = await adaWaitsOnThePerson()
      const replied = await callOn(agentToolsFor(host, ada), 'reply_to_parent', {
        piece: 'W1.1',
        outcome: 'done',
        summary: 'the pages are built',
      })
      expect(replied, JSON.stringify(replied)).toMatchObject({ outcome: 'ok' })
      await settle()
      expect(pieceOf(ada, piece)?.state).toBe('answered')
      // ⚑ THE CONTROL — read fresh, Ada no longer needs anybody.
      expect(stateOf(ada)?.is).not.toBe('needs-you')
      expect(host.waitingOnWhoWroteForAPerson().rows).toEqual([])
      // 🔴 …and the windows were told so. Without `work_replied` in the set nothing marks Ada (the
      // reply marks only those waiting on her, and her giver), so this would stay needs you.
      expect(lastSaid(ada)).toEqual(stateOf(ada))
    })
  })

  describe('task wait timestamps and fold freshness', () => {
    it('two holders keep their task timestamps and create no reply attention', async () => {
      const { brobot, brobotTools, ada, piece } = await aGiverAndItsHelper()
      await callOn(brobotTools, 'create_agent', { profile_slug: 'tester' })
      const second = await callOn(brobotTools, 'give_work', {
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'tester',
        to: 'new',
        conversation_title: 'Review the pages',
        title: 'Review the pages',
        brief: 'review the pages',
      })
      expect(second, JSON.stringify(second)).toMatchObject({ outcome: 'ok', label: 'W1.2' })
      const bob = second.agent as string
      await waitFor(() => stallNoticesIn(brobot).length === 2, 'the giver to be told of W1.2')
      await waitFor(() => turnsIn(brobot) >= 2, 'the turn the second notice opened')
      await settle()

      // The person writes to the SECOND helper first, then to Ada.
      await aPersonWritesTo(bob, 'how is the review?')
      await aPersonWritesTo(ada, 'is it done?')
      const bobs = pieceOf(bob, second.piece as string)?.answeredAPersonAt ?? Number.NaN
      const adas = pieceOf(ada, piece)?.answeredAPersonAt ?? Number.NaN
      expect(bobs).toBeLessThan(adas)

      // Both task timestamps remain, but neither answer invents an attention entry.
      expect(wrote(bob).map((row) => row.answeredAPersonAt)).toEqual([bobs])
      expect(wrote(ada).map((row) => row.answeredAPersonAt)).toEqual([adas])
      expect(store.piecesWaitingOnWhoWrote().rows).toEqual([])
      expect(host.waitingOnWhoWroteForAPerson().rows).toEqual([])
      expect(host.readWorkspace().needsYou).toEqual({ counted: 'in-full', count: 0 })
    })

    it('⛔ a rebuilt ledger is folded again, even when it ends at the same ordinal as the one kept', async () => {
      const { brobot, ada, piece } = await adaWaitsOnThePerson()
      // ⚑ THE CONTROL — read twice, the second from what was kept: the piece is listed both times.
      expect(wrote(ada).map((row) => row.piece)).toEqual([piece])
      expect(wrote(ada).map((row) => row.piece)).toEqual([piece])

      // Ada's ledger is rebuilt as a new generation with the SAME ordinals, so its newest row is the
      // one the kept fold was keyed on — but there the turn was opened by the giver's note, not by
      // the person, so its end stalls W1.1.
      const asTheGiversNote = (event: TranscriptEvent): TranscriptEvent =>
        event.type === 'user_turn' && event.attribution === undefined
          ? {
              type: 'user_turn',
              text: event.text,
              attribution: 'app_authored',
              relayedFrom: brobot,
              says: 'note',
            }
          : event
      const rows = store.events(ada)
      const newest = rows.at(-1)?.ordinal
      const next = store.beginGeneration(ada)
      store.appendGeneration(
        ada,
        next,
        rows.map((row) => ({
          ordinal: row.ordinal,
          event: asTheGiversNote(row.event),
          at: row.at,
        })),
      )
      expect(store.promoteGeneration(ada, next, { normalizerVersion: 1, derivedThrough: 0 })).toBe(
        true,
      )
      expect(store.events(ada).at(-1)?.ordinal).toBe(newest)
      // ⚑ The rebuild took: the fold of the new generation stalls the piece.
      expect(pieceOf(ada, piece)).toMatchObject({ state: 'stalled', stalledBecause: 'turn_ended' })

      expect(wrote(ada)).toEqual([])
      expect(store.piecesWaitingOnWhoWrote().rows).toEqual([])
      expect(host.waitingOnWhoWroteForAPerson().rows).toEqual([])
    })

    it('⛔ a ledger with a row that cannot be read is never kept: every read counts the row', async () => {
      const { ada, piece } = await adaWaitsOnThePerson()
      // ⚑ THE CONTROL — a clean ledger: nothing unread.
      expect(store.piecesWaitingOnWhoWrote().rowsUnread).toBe(0)

      // A torn `status` row after everything else: the piece fold reads it and skips it (W1.1 is
      // unchanged — the turn before it already ended), and no wait read selects it.
      db.prepare(
        `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         VALUES (?, ?, 0, ?, 'status', '{not json', ?)`,
      ).run('evt_torn_status_90000', ada, 90_000, tick())

      for (let attempt = 0; attempt < 2; attempt++) {
        const unread = rowsUnreadOnce()
        expect(wrote(ada, unread).map((row) => row.piece)).toEqual([piece])
        expect(unread.count).toBe(1)
      }
      // The retired attention reader opens no ledger; it does not claim to have read this row.
      expect(host.waitingOnWhoWroteForAPerson()).toMatchObject({
        rows: [],
        walk: 'no-ledger',
        ledgers: 0,
        rowsUnread: 0,
      })
    })
  })
})
