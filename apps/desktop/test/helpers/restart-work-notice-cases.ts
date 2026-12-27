import type { Notice, RestartWorld } from '../lib/restart-world'
import { ITS_TURN_WAS_STOPPED } from '../lib/restart-world'

import { RuntimeHost as GiverNoticeHost } from './giver-notice-host'
import { waitFor } from '../lib/f093-host'
import { callOn } from './call-tool'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import type { AgentToolset } from '@brobot2/runtime'
import { createSessionStore } from '../../src/main/db/session-store'
import { theFirstFreeName } from '../lib/the-first-free-name'

export function registerRestartWorkNoticeCases(world: RestartWorld): void {
  const {
    ledger,
    giveTo,
    theFourOpen,
    quitAndRelaunch,
    listed,
    personPresses,
    buildHost,
    tick,
    crashAndRelaunch,
    letItSettle,
  } = world

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §7 · 699 — what a quit left open, everywhere
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§7 · 699 · what a quit left open, everywhere', () => {
    /** ⚑ Every `work_interrupted` row in one ledger, as the payload the fold and the card read. */
    const asksIn = (sessionId: string): TranscriptEvent[] =>
      ledger(sessionId).filter((event) => event.type === 'work_interrupted')

    /** ⚑ The open piece each child was given below, by the child — the Work tab's row is its. */
    const theOpenPiece = new Map<string, string>()

    /** ⚑ Give a child work and wait for its turn to END with the work still open (`turn_ended`). */
    const giveAndLetItStall = async (
      tools: AgentToolset,
      child: string,
      text: string,
    ): Promise<void> => {
      const piece = await giveTo(tools, child, text)
      theOpenPiece.set(child, piece)
      await waitFor(
        () =>
          world.store
            .piecesOwnedBy(child)
            .some((one) => one.piece === piece && one.stalledBecause === 'turn_ended'),
        'the child’s turn to end with the work open',
      )
    }

    /** ⚑ The Work tab's row for the open piece a parent gave one child — `workGivenBy`. */
    const workTabRow = async (
      parent: string,
      child: string,
    ): Promise<Record<string, unknown> | undefined> => {
      const piece = theOpenPiece.get(child)
      return (await world.host.workGivenBy(parent)).rows.find((row) => row.piece === piece) as
        Record<string, unknown> | undefined
    }

    // ⛔ **F-c · `end_agent on a child the quit left open writes the ask a running child’s end
    // writes` retired with `end_agent` (D-017, commit 3).** Its control below stays: a person's
    // Close writes no ask.

    it('⚑ F-c control · a PERSON’s Close writes no ask — of a running conversation, or of one the quit left open', async () => {
      const { lead, children } = await theFourOpen('auto')
      const { sessionId: own } = await world.host.createSession(
        { provider: 'claude', profileId: 'lead-2', approvalMode: 'auto', cwd: world.root },
        world.window,
      )
      await world.host.close(own, world.window)
      await quitAndRelaunch()
      await world.host.close(children[0], world.window)

      expect(asksIn(own)).toEqual([])
      expect(asksIn(children[0])).toEqual([])
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      expect(listed(lead)).toEqual({ running: 'not-running' })
    })

    it('🔴 F-d · the Work tab reads the durable word and no process fact — through a quit and a person’s Close, and a window is told to re-read', async () => {
      const { lead, children, leadTools } = await theFourOpen('auto')
      await giveAndLetItStall(leadTools, children[0], 'the work the quit interrupted')
      await giveAndLetItStall(leadTools, children[1], 'the work its parent will end')
      await quitAndRelaunch()

      // ⚑ **The durable word is the turn's, and the quit did not move it** (D-016c — a stop moves no
      // piece). ⛔ `699` read the quit's ending here with a live *kept open* fact beside it, so the
      // tab would not say *has ended*; neither is on the row now: a process fact is never shown.
      expect(await workTabRow(lead, children[0])).toMatchObject({ stalledBecause: 'turn_ended' })
      expect(await workTabRow(lead, children[0])).not.toHaveProperty('holderKeptOpen')

      // ⚑ **Live**: a person closes the other one. ⛔ Until commit 3 this was its parent's
      // `end_agent`, which went with that tool. ⚑ **D-017b** — a Close of a conversation nothing
      // runs is nothing to do (the quit's stamp it took is gone), so the person opens it first, and
      // the Close is a stop of what runs.
      await personPresses(lead)
      await personPresses(children[1])
      expect(listed(children[1])).toEqual({ running: 'in-a-window' })
      world.announced.length = 0
      await world.host.close(children[1], world.window)
      expect(listed(children[1])).toEqual({ running: 'not-running' })
      expect(await workTabRow(lead, children[1])).toMatchObject({ stalledBecause: 'turn_ended' })
      expect(await workTabRow(lead, children[1])).not.toHaveProperty('holderKeptOpen')
      // 🔴 **…and a window is TOLD to re-read it** — the Work tab re-reads on `work` alone, and the
      // ending of a conversation holding open work announces it (`689`).
      expect(world.announced.map((change) => change.what)).toContain('work')
    })

    it('⚑ F-d control · a person’s Close of one holding NO open work announces no work', async () => {
      const { children } = await theFourOpen('auto')
      await quitAndRelaunch()
      // ⚑ **D-017b** — as above: a Close is a stop of what runs, so it is running first.
      await personPresses(children[0])
      world.announced.length = 0
      await world.host.close(children[0], world.window)
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      // ⚑ The conversations moved and nothing a Work tab reads did.
      expect(world.announced.map((change) => change.what)).toContain('conversations')
      expect(world.announced.map((change) => change.what)).not.toContain('work')
    })

    it('⚑ F-d controls · a RUNNING holder and a CRASH-closed one read the same — the turn’s word, and no process fact', async () => {
      await world.host.closeAll()
      world.host = buildHost(GiverNoticeHost)
      const { lead, children, leadTools } = await theFourOpen('auto')
      await giveAndLetItStall(leadTools, children[0], 'the work of a running child')
      expect(await workTabRow(lead, children[0])).toMatchObject({ stalledBecause: 'turn_ended' })
      expect(await workTabRow(lead, children[0])).not.toHaveProperty('holderKeptOpen')

      // ⚑ **The stall predates the crash, so the launch leaves its word alone** — `work_restarted`
      // passes over a task already `stalled` — and the rail lists the holder with nothing running
      // it. ⚑ **D-016c** — `699`'s live fact, which a crash-closed holder carried, went with the
      // kept-open family: whether a process runs is never part of the row.
      // Keep this durable-state control independent of another reminder-driven turn.
      expect(
        createSessionStore(world.db, tick, undefined, theFirstFreeName)
          .workGivenOutBy(lead)
          .rows.find((row) => row.piece === theOpenPiece.get(children[0])),
      ).toMatchObject({ stalledBecause: 'turn_ended' })
      crashAndRelaunch(GiverNoticeHost)
      expect(await workTabRow(lead, children[0])).toMatchObject({ stalledBecause: 'turn_ended' })
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      expect(await workTabRow(lead, children[0])).not.toHaveProperty('holderKeptOpen')
    })

    it('🔴 F-d · the notice’s OWN report says what its words say — the turn the quit interrupted, and nothing about a process', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      await giveTo(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      await personPresses(lead)

      const notices = (): { text: string; work: unknown }[] =>
        ledger(lead).flatMap((event) =>
          (event.type === 'user_turn' || event.type === 'message_queued') &&
          event.text.includes('is not being worked on')
            ? [{ text: event.text, work: event.work }]
            : [],
        )
      // ⚠️ **Found by its words, never by its position** — `699` observed an earlier notice from the
      // quit's own teardown taking `notices()[0]` under load.
      const saysTheTurnWasStopped = (): { text: string; work: unknown } | undefined =>
        notices().find((one) => one.text.includes(ITS_TURN_WAS_STOPPED))
      await waitFor(
        () => saysTheTurnWasStopped() !== undefined,
        'the lead to be told the turn the quit interrupted',
      )
      const notice = saysTheTurnWasStopped()
      // ⚑ The premise: the WORDS say the turn the quit interrupted (D-016c).
      expect(notice?.text).toContain(ITS_TURN_WAS_STOPPED)
      // ⛔ **`699` measured the report saying `conversation_ended` under a body that said the child
      // was open.** ⚑ Now the row's word is the body's — one account of one row — and the report
      // carries no fact about a process.
      expect(notice?.work).toMatchObject({
        state: 'stalled',
        stalledBecause: 'turn_interrupted',
      })
      expect(notice?.work).not.toHaveProperty('holderKeptOpen')
      // ⚑ **Two measurements, not one read twice** (`699`'s review). ⚑ The assertion above read the
      // row through `store.events`, which is the store's field-by-field bound (`518`) — so a bound
      // that dropped the field fails THERE. ⚑ This one reads the BYTES on disk, so a report that
      // was never written with the field fails here as well, and the two are told apart.
      const raw = (
        world.db
          .prepare(
            `SELECT payload FROM events WHERE session_id = ? AND type IN ('user_turn', 'message_queued')`,
          )
          .all(lead) as { payload: string }[]
      )
        .map((row) => JSON.parse(row.payload) as { text?: string; work?: unknown })
        .find((payload) => payload.text?.includes(ITS_TURN_WAS_STOPPED) === true)
      expect(raw?.work).toMatchObject({ stalledBecause: 'turn_interrupted' })
      expect(raw?.work).not.toHaveProperty('holderKeptOpen')
    })

    /**
     * ⚑ **D-017b retired F-l's reading** — `closedBecauseTheAppDidNotFinishQuitting` on both halves,
     * and the quit's *began closing* record it was read off (`theQuitIsClosing`): *closed because
     * BroBot did not finish quitting* is a sentence about a process, and no row says one now. ⚑ What
     * stays is its negative, on every shape F-l measured: after a crash, and after a quit that began
     * and did not finish, each row is listed — nothing runs it — and says nothing about why.
     */
    it('🔴 F-l, D-017b · after a CRASH or a quit that did not finish, every row is listed as any other — no word says why', async () => {
      const { lead, children } = await theFourOpen()
      crashAndRelaunch()
      for (const id of [lead, ...children]) {
        expect(listed(id), id).toEqual({ running: 'not-running' })
      }
      // ⚑ **…and the UNRESUMABLE half** — a conversation a crash caught before its first turn named it.
      world.db
        .prepare('UPDATE provider_session SET external_ref = NULL WHERE id = ?')
        .run(children[0])
      const unresumable = world.host
        .unresumableSessions()
        .find((one) => one.sessionId === children[0])
      expect(unresumable, 'the premise: it is on the unresumable half').toBeDefined()
      expect(unresumable).not.toHaveProperty('closedBecauseTheAppDidNotFinishQuitting')

      // ⚑ **A quit whose record never lands** — every teardown wrote `ended`, nothing says it finished.
      await personPresses(lead)
      const quitting = world.store
      quitting.closedByTheQuit = () => {
        throw new Error('the app stopped before the quit recorded what it closed')
      }
      await quitAndRelaunch()
      expect(world.host.resumableSessions().find((one) => one.sessionId === lead)?.status).toBe(
        'ended',
      )
      expect(listed(lead)).toEqual({ running: 'not-running' })
    })

    // ⛔ **F-c · `…and a HELD notice is taken back when its parent ends a child whose START is in
    // flight` retired with `end_agent` (D-017, commit 3).** ⚑ Its control (*a held notice whose
    // words are still TRUE is not taken back*) had already gone with D-017 · R3: a quit hands a held
    // message on to the next start now.
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §8 · 702 · the conversation the quit stopped, told everywhere
  // ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * ⚑ **D-017 · R2/R3 and D-016c — what a person's Close does to what the commander was told.**
   * ⛔ `702` F-1 measured a Close making *"it is still open"* false, so the held notice was taken
   * back and the commander told *"has ended"*. ⚑ A Close is a STOP now, and a stop moves no piece,
   * so the words it was told — the turn the quit interrupted — stay true: the F-1 arms below measure
   * that nothing is taken back and nothing more is said.
   */
  describe('§8 · 702 · the conversation the quit stopped, told everywhere', () => {
    const endingOf = (
      sessionId: string,
      messageId: string | undefined,
    ): (TranscriptEvent & { reason?: string; detail?: string }) | undefined =>
      ledger(sessionId).find(
        (event) => event.type === 'message_unqueued' && event.messageId === messageId,
      ) as (TranscriptEvent & { reason?: string; detail?: string }) | undefined

    const retracted = (sessionId: string): TranscriptEvent[] =>
      ledger(sessionId).filter(
        (event) => event.type === 'message_unqueued' && event.reason === 'retracted',
      )

    const { noticesAbout, saying, inThePersonsBand, expectOnlyTheReadNotice } = world
    const give = giveTo

    /** ⚑ The notice that OPENED the lead's turn — sent, so read — saying the turn the quit stopped. */
    const readTheStoppedTurn = async (lead: string, taskId: string): Promise<Notice> => {
      await waitFor(
        () =>
          saying(noticesAbout(lead, taskId), ITS_TURN_WAS_STOPPED).some(
            (one) => one.type === 'user_turn',
          ),
        'the lead to read the turn the quit interrupted',
      )
      const read = saying(noticesAbout(lead, taskId), ITS_TURN_WAS_STOPPED)[0]
      if (read === undefined) throw new Error('unreachable')
      return read
    }

    const bandRow = (taskId: string) =>
      world.host.stalledWorkForAPerson().rows.find((row) => row.piece === taskId)

    it('🔴 F-1 · a person’s Close of a child the quit left open leaves the HELD notice standing — its words are still true, and nothing more is said', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const tasks = [
        await give(leadTools, children[0], 'the work of the first'),
        await give(leadTools, children[1], 'the work of the second'),
      ]
      await quitAndRelaunch()
      await personPresses(lead)
      // ⚑ **One notice per child's work, one behind the other** — the first opens the lead's turn
      // (which parks on the double's card), the second is HELD behind it.
      const heldNotices = (): Notice[] =>
        tasks.flatMap((taskId) =>
          saying(noticesAbout(lead, taskId), ITS_TURN_WAS_STOPPED).filter(
            (one) => one.type === 'message_queued',
          ),
        )
      await waitFor(() => heldNotices().length > 0, 'a notice about the stopped turn to be held')
      const held = heldNotices()[0]
      const taskId = held?.work?.piece ?? ''
      const holder = taskId === tasks[0] ? children[0] : children[1]
      const other = holder === children[0] ? children[1] : children[0]
      const otherTask = (taskId === tasks[0] ? tasks[1] : tasks[0]) ?? ''

      // ⚑ **A PERSON's Close** — the rail's gesture (the commander's own `end_agent` went with
      // D-017's commit 3).
      await world.host.close(holder, world.window)
      expect(listed(holder)).toEqual({ running: 'not-running' })
      await letItSettle()

      // ⚑ **D-017 and D-016c — the Close is a stop, and a stop moves no piece**: the held words are
      // true, so nothing takes them back, and the commander is told nothing more.
      expect(endingOf(lead, held?.messageId)).toBeUndefined()
      expect(retracted(lead)).toEqual([])
      expect(noticesAbout(lead, taskId)).toEqual([held])
      // ⚑ **What it was told is still what is true** — the durable record a later launch reads.
      expect(world.store.workReportedTo(lead).has(taskId)).toBe(true)

      // ⚑ **THE CONTROL, one child over**: not closed, and nothing about it moves either.
      expect(listed(other)).toEqual({ running: 'not-running' })
      expect(saying(noticesAbout(lead, otherTask), ITS_TURN_WAS_STOPPED)).toHaveLength(1)
      // ⚑ **…and the person's band agrees** — the complement: both commanders' work was told, so
      // neither is a person's to see (`workReportedTo`, read by both recipients).
      expect(inThePersonsBand(otherTask)).toBe(0)
      expect(inThePersonsBand(taskId)).toBe(0)
    })

    it('🔴 F-1 · …and a commander that already READ its notice is told nothing more when a person closes the child', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const taskId = await give(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      await personPresses(lead)
      // ⚑ The premise: the notice opened its turn, so it is on the wire — read, and not retractable.
      await readTheStoppedTurn(lead, taskId)

      await world.host.close(children[0], world.window)
      await letItSettle()

      // ⚑ **D-017 and D-016c** — what it read is still true of a conversation a person closed: a
      // stop moves no piece. Nothing is taken back, and nothing more is pushed.
      expect(noticesAbout(lead, taskId)).toHaveLength(1)
      expect(retracted(lead)).toEqual([])
      expect(world.store.workReportedTo(lead).has(taskId)).toBe(true)
    })

    it('🔴 F-1 · a commander NOT running when its child is closed is told nothing when it next comes up — and the person is shown nothing', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const taskId = await give(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      await personPresses(lead)
      await readTheStoppedTurn(lead, taskId)
      // ⚑ The person closes the commander, and then the child.
      await world.host.close(lead, world.window)
      await world.host.close(children[0], world.window)
      // ⚑ **D-017 — the complement** (`workReportedTo`, one answer for both recipients): what the
      // commander was told is still true, so nothing is owed, and the PERSON is shown nothing.
      expect(inThePersonsBand(taskId)).toBe(0)

      await expectOnlyTheReadNotice(lead, taskId)
    })

    it('⚑ F-1 control · a band row whose giver was told NOTHING is a person’s to see — on the turn the quit interrupted', async () => {
      const { children, leadTools } = await theFourOpen()
      const taskId = await give(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      // ⚑ The lead is never pressed, so nothing is ever pushed to it: the band's ordinary row.
      // ⚑ **D-016c** — the row carries no fact about what its giver was told (the R54 leads went
      // with the kept-open family): being on the band is what says nobody was told.
      await world.host.close(children[0], world.window)
      expect(inThePersonsBand(taskId)).toBe(1)
      expect(bandRow(taskId)?.because).toBe('turn_interrupted')
    })

    /**
     * ⛔ **F-1 · *a notice taken back before it was read is not a telling* retired with its subject
     * (D-016c).** It pinned `702`'s rule that a held *still open* notice the closing took back was
     * no receipt, which existed for the kept-open take-back. ⚑ A receipt stands now unless its
     * message was abandoned — a notice this app took back stands as told (R69).
     */

    it('⚑ F-1 control · …while the child is NOT closed, what it read is still true — it is told nothing again, and the person is shown nothing', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const taskId = await give(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      await personPresses(lead)
      await readTheStoppedTurn(lead, taskId)
      await world.host.close(lead, world.window)
      // ⚑ **One fact over from the arm above**: the child is NOT closed.
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      expect(inThePersonsBand(taskId)).toBe(0)

      await expectOnlyTheReadNotice(lead, taskId)
    })

    /**
     * ⚑ **D-017 · R1 — a start that fails ends nothing.** ⛔ This measured the failed start CLOSING the
     * child, so its commander was told *"has ended"*. ⚑ The row is still one a message is sent to —
     * that message's own start answers why it cannot run it — so the commander is told nothing more.
     */
    it('🔴 F-1 · …the same when a start finds the child’s provider no longer has it — nothing more is said', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const taskId = await give(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      await personPresses(lead)
      await readTheStoppedTurn(lead, taskId)
      // ⛔ **The provider forgets what it issued**, and a PERSON presses the child.
      world.issued.forgetAll()
      await world.host.resumeSession(children[0], world.window).catch(() => 'refused')
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      await letItSettle()

      expect(noticesAbout(lead, taskId)).toHaveLength(1)
      expect(world.store.workReportedTo(lead).has(taskId)).toBe(true)
    })

    // ⛔ **F-1 control · `its commander’s OWN end is its telling` retired with `end_agent` (D-017,
    // commit 3)** — nothing ends a conversation now.

    /**
     * ⚑ **D-017 · R18 — `list_tasks` reads a child the quit left open in the one state.** ⛔ This
     * measured the work row carrying the quit's *kept open* fact beside the stall, so that door did
     * not read *ended* about an open child. ⚑ The row says the history (`stalled_because`) and what
     * the holder is doing now (`given_to_is`) — `idle` — and no kept-open fact beside them.
     * ⚠️ **D-016** took the `list_projects` half (its work row and its card) with projects.
     */
    it('🔴 F-2 · list_tasks reads a child the quit left open in the one state, idle — before and after a person’s Close', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const taskId = await give(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      const tools = await personPresses(lead)

      const gaveOut = async (): Promise<Record<string, unknown> | undefined> =>
        ((await callOn(tools, 'list_tasks', {})).you_gave as Record<string, unknown>[]).find(
          (row) => row.piece === taskId,
        )
      // ⚑ **The durable word stays** — the turn the quit interrupted really did stop the work
      // (D-016c: the TURN's cause, never the quit's) — and `given_to_is` reads the holder in the ONE
      // state.
      expect(await gaveOut()).toMatchObject({
        stalled_because: 'turn_interrupted',
        given_to_is: 'idle',
      })
      expect(await gaveOut()).not.toHaveProperty('holder_kept_open')

      // ⚑ **D-017 · R2** — a person's Close is a stop and a message still starts the child, and
      // (D-016c) a stop moves no piece, so the row reads the same.
      await world.host.close(children[0], world.window)
      expect(await gaveOut()).toMatchObject({
        stalled_because: 'turn_interrupted',
        given_to_is: 'idle',
      })
    })
  })
}
