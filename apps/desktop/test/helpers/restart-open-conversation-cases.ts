import type { RestartWorld } from '../lib/restart-world'
import { ITS_TURN_WAS_STOPPED } from '../lib/restart-world'

import { waitFor } from '../lib/f093-host'
import { callOn } from './call-tool'
import { describe, expect, it } from 'vitest'
import { FakeLaunchGate } from '@brobot2/runtime/testing'
import { stalledWorkSaid } from '../../src/shared/stalled-work'

export function registerOpenConversationCases(world: RestartWorld): void {
  const {
    theFourOpen,
    listed,
    quitAndRelaunch,
    letItSettle,
    personPresses,
    answered,
    textOf,
    giveTo,
    ledger,
    crashAndRelaunch,
    sendUsageWithNotes,
  } = world

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §1 · the incident
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§1 · four open conversations, a graceful quit, a relaunch', () => {
    it('🔴 all four come back — listed, nothing running them — and the relaunch starts no provider for any of them', async () => {
      const { lead, children } = await theFourOpen()
      // The premise: the lead is the person's, in a window; its three children are nobody's.
      expect(listed(lead)?.running).toBe('in-a-window')
      for (const id of children) expect(listed(id)?.running, id).toBe('unwatched')
      const before = world.launched.length
      await quitAndRelaunch()
      await letItSettle()

      for (const id of [lead, ...children]) {
        // ⛔ **Not running** — nothing was started. ⚑ **D-017b** — and no *kept open* beside it: the
        // row is a conversation like any other, and a message from its view continues it.
        expect(listed(id), id).toEqual({ running: 'not-running' })
      }
      expect(
        world.launched.length,
        'a launch spent a provider on a conversation nobody spoke to',
      ).toBe(before)
    })

    it('⚑ the person presses the lead, and its first message is answered', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const before = world.launched.length

      await personPresses(lead)
      expect(world.launched.length - before).toBe(1)
      await world.host.send(lead, 'where were we', world.window)
      await waitFor(() => answered(lead, 'where were we'), 'the lead to answer')
      // ⚑ **Open, and in a window now** — the pressed conversation is the person's again.
      expect(listed(lead)).toEqual({ running: 'in-a-window' })
      // ⛔ **…and ONLY it**: nobody spoke to its three children, so nothing started them.
      await letItSettle()
      expect(world.launched.length - before).toBe(1)
      for (const child of children) {
        expect(listed(child), child).toEqual({ running: 'not-running' })
      }
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §2 · what a parent reads, and what its message does
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§2 · the parent and its children that came back open', () => {
    it('🔴 the lead’s message_agent to a child reaches it — the child is started by that send, and answers', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const leadTools = await personPresses(lead)
      const [child] = children
      const before = world.launched.length

      // ⚑ **D-016 · a `note`** — the lead holds no open piece of this child's to follow up.
      const { structured: said, text } = await textOf(leadTools, 'message_agent', {
        agent: child,
        kind: 'note',
        text: 'are you still there',
      })
      expect(said, JSON.stringify(said)).toMatchObject({ outcome: 'ok', agent: child })
      // ⛔ **Not *"was idle"***: nothing was running in it. ⚑ **D-017 · R1** — any stopped
      // conversation is started for a message, so the receipt says what reached it and never
      // whether it ran.
      // ⚑ **D-016 · commit 7 · R3** — the child named by the piece it owns, where it printed its id.
      // The receipt does not echo the kind the call declared.
      expect(text).toMatch(/^Delivered to conversation W4\.1 · the mock-dev half of the work\./)
      expect(text).not.toContain('as note')
      expect(text).not.toContain('was idle')
      // ⛔ **Exactly one launch, and it is THAT child's** — the other two were not spoken to.
      expect(world.launched.length - before).toBe(1)
      expect(world.launched.at(-1)?.kind).toBe('resume')
      await waitFor(() => answered(child, 'are you still there'), 'the child to answer')
      expect(listed(child)).toEqual({ running: 'unwatched' })
      for (const other of children.slice(1)) {
        expect(listed(other), other).toEqual({ running: 'not-running' })
      }
    })

    it('⚑ while its start is IN FLIGHT it is one starting conversation — not also one still waiting', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const tools = await personPresses(lead)
      // ⛔ **Held inside the launch** — the reservation exists and the stamp has not been cleared yet,
      // because only a reopen that ARRIVES writes `reopened`. ⚑ The gate is read per launch, so
      // the lead's own press above was not held.
      world.gate = new FakeLaunchGate()
      const sending = callOn(tools, 'message_agent', {
        agent: children[0],
        kind: 'note',
        text: 'are you there',
      })
      await waitFor(() => (world.gate?.held ?? 0) > 0, 'the child’s start to be inside its launch')
      // ⚑ **D-017b — the rail's row carries the ONE state** (`ResumableSessionInfo.state`), so it
      // says what `list_agents` says below, and never a second, process-shaped word beside it.
      expect(
        world.host.resumableSessions().find((one) => one.sessionId === children[0])?.state,
      ).toEqual({
        is: 'active',
      })
      const all = await callOn(tools, 'list_agents', {})
      const named = (all.agents as { agent: string; state: string }[]).filter(
        (card) => card.agent === children[0],
      )
      // ⚑ **D-017 · R11 — *starting* reads `active`**: something is on its way into it.
      expect(named).toEqual([expect.objectContaining({ state: 'active' })])
      world.gate.release()
      expect((await sending).outcome).toBe('ok')
    })

    it('⚑ list_agents names the three, and get_agent_status answers for one — without starting it', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const leadTools = await personPresses(lead)
      const before = world.launched.length

      const all = await callOn(leadTools, 'list_agents', {})
      const cards = all.agents as { agent: string; state: string; parent: string | null }[]
      for (const child of children) {
        // ⚑ **Every field a card carries, from the ledger** — the parent its row names (and
        // `spawnedBy` is that parent: the start its next message makes writes the same). ⚠️ D-016
        // took the card's `project`, and the spawn reason with `spawn_agent`.
        expect(
          cards.find((card) => card.agent === child),
          child,
        ).toMatchObject({
          // ⚑ **D-017 · R11 — the one state**: a conversation this app is not running, owed
          // nothing, is `idle` — whether a process runs is not a state.
          state: 'idle',
          parent: lead,
          spawnedBy: lead,
          provider: 'claude',
        })
      }
      const one = await callOn(leadTools, 'get_agent_status', { agent: children[0] })
      expect(one).toMatchObject({ outcome: 'ok', agent: { state: 'idle' } })
      expect(world.launched.length - before, 'reading a card started a provider').toBe(0)
    })

    // ⛔ **`end_agent closes a child that came back open` retired with `end_agent` (D-017, commit
    // 3)** — nothing ends a conversation now.

    it('⚑ interrupt_agent on a child that came back open interrupts nothing and starts nothing', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const leadTools = await personPresses(lead)
      const before = world.launched.length

      const interrupted = await callOn(leadTools, 'interrupt_agent', {
        agent: children[0],
        reason: 'check',
      })
      // ⛔ **`asked: false`** — nothing is running in it, so nothing was asked; `asked: true` would
      // be the claim `interrupt_agent`'s own note exists to keep honest.
      expect(interrupted, JSON.stringify(interrupted)).toMatchObject({
        outcome: 'ok',
        asked: false,
        state: 'idle',
      })
      expect(world.launched.length - before).toBe(0)
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    /**
     * ⚑ **D-016 · re-aimed: taking a piece back TELLS its owner, and that starts it** (ruling 8 —
     * `withdraw_task` wakes a stopped owner to hear the notice). ⛔ This measured the take-back
     * starting nothing, which was true while nothing was said to the owner.
     */
    it('⚑ withdraw_task takes work back from a child that came back open — and starts none of them to tell it', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const piece = await giveTo(leadTools, children[0], 'the work to take back')
      await quitAndRelaunch()
      const tools = await personPresses(lead)
      const before = world.launched.length

      const withdrawn = await callOn(tools, 'withdraw_task', { piece })
      // The child runs nothing after the relaunch: the notice is held for its next input, and
      // nothing starts it just to tell it.
      expect(withdrawn, JSON.stringify(withdrawn)).toMatchObject({
        outcome: 'ok',
        delivery: 'held',
      })
      expect(world.store.piecesOwnedBy(children[0]).find((one) => one.piece === piece)?.state).toBe(
        'withdrawn',
      )
      await letItSettle()
      expect(world.launched.length - before).toBe(0)
      for (const other of children) {
        expect(listed(other), other).toEqual({ running: 'not-running' })
      }
    })

    it('🔴 its parent is told the turn the quit interrupted, never that its conversation has ended — pushed and listed', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      // ⚑ **D-016 · only what it is told from here on** — the four were made by gives whose briefs
      // ended in `auto`, and the lead was told about each before its child handed the piece back.
      const toldBefore = ledger(lead).length
      await giveTo(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()
      const tools = await personPresses(lead)

      const toldTheLead = (): string[] =>
        ledger(lead)
          .slice(toldBefore)
          .flatMap((event) =>
            (event.type === 'user_turn' || event.type === 'message_queued') &&
            event.text.includes('is not being worked on')
              ? [event.text]
              : [],
          )
      await waitFor(() => toldTheLead().length > 0, 'the lead to be told about its work')
      // ⛔ **Measured before `692`: *"the conversation it was given to has ended"*** — about a child
      // the rail and its own card call open. ⚑ **D-016c — the TURN's cause**: the quit interrupted
      // the turn the child was parked in, and no cause or sentence names the stop itself (`692`'s
      // kept-open words, and its negative against *"has ended"*, went with the stop cause).
      expect(toldTheLead().join('\n')).toContain(ITS_TURN_WAS_STOPPED)
      // ⚑ **D-017 · R11 — `list_tasks` says the history, and `given_to_is` what the child is doing
      // now**: the same cause, and no second, process-shaped reading of its own.
      const { text } = await textOf(tools, 'list_tasks', {})
      expect(text).toContain(ITS_TURN_WAS_STOPPED)
    })

    it('🔴 735 · a person’s first message to that child, refused after its start, while its lead RUNS: the start is undone, and the lead’s last word is still true', async () => {
      // ⚑ **Measured in `735`'s review**: the reopen told the running lead *"that conversation was
      // started again"* (`661`), and a stop would then have pushed *"has ended"* — so the door kept
      // the start for a running giver. ⚑ **D-016c — a start and a stop tell nobody anything**, so
      // the door undoes the start as it does for a giver that is not running (below), and what the
      // lead read — the turn the quit interrupted — is still true of its child.
      const { lead, children, leadTools } = await theFourOpen()
      const [child] = children
      const piece = await giveTo(leadTools, child, 'the work the quit interrupted')
      await quitAndRelaunch()
      await personPresses(lead)
      const toldTheLead = (): string[] =>
        ledger(lead).flatMap((event) =>
          event.type === 'user_turn' || event.type === 'message_queued' ? [event.text] : [],
        )
      await waitFor(
        () => toldTheLead().some((text) => text.includes(ITS_TURN_WAS_STOPPED)),
        'the lead to be told the turn the quit interrupted',
      )
      await letItSettle()
      const toldBefore = toldTheLead().length
      const answer = await sendUsageWithNotes(child)

      if (!('notSent' in answer)) throw new Error(JSON.stringify(answer))
      expect(answer.notSent.refusedBy).toBe('after-the-start')
      // ⚑ **Undone, as for a lead that is not running** — nothing runs it, and nothing is handed over.
      expect(answer.notSent.running).toBeNull()
      await letItSettle()
      expect(listed(child)).toEqual({ running: 'not-running' })
      // ⛔ **Nothing more for the lead to read** — the start and its undo told nobody anything, and
      // its last word, the turn the quit interrupted, is still what the piece says.
      expect(toldTheLead().slice(toldBefore)).toEqual([])
      expect(
        world.store.piecesOwnedBy(child).find((one) => one.piece === piece)?.stalledBecause,
      ).toBe('turn_interrupted')
    })

    it('🔴 735 · …and while its lead is NOT running: the start is undone, and the lead, started later, reads the true word', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      const [child] = children
      await giveTo(leadTools, child, 'the work the quit interrupted')
      await quitAndRelaunch()
      const answer = await sendUsageWithNotes(child)

      if (!('notSent' in answer)) throw new Error(JSON.stringify(answer))
      expect(answer.notSent.refusedBy).toBe('after-the-start')
      // ⚑ **D-017b** — no `stillWaiting`: undone, nothing runs it, and nothing is handed over.
      expect(answer.notSent.running).toBeNull()
      expect(listed(child)).toEqual({ running: 'not-running' })
      await personPresses(lead)
      const toldTheLead = (): string =>
        ledger(lead)
          .flatMap((event) =>
            event.type === 'user_turn' || event.type === 'message_queued' ? [event.text] : [],
          )
          .join('\n')
      // ⚑ **D-016c — the true word is the turn the quit interrupted**: neither the start nor its
      // undo moved the piece.
      await waitFor(
        () => toldTheLead().includes(ITS_TURN_WAS_STOPPED),
        'the lead to be told the turn the quit interrupted',
      )
    })

    it('🔴 the PERSON is told the same — the band of work nobody was told about says the turn the quit interrupted', async () => {
      const { children, leadTools } = await theFourOpen()
      await giveTo(leadTools, children[0], 'the work the quit interrupted')
      await quitAndRelaunch()

      // ⚑ **The premise: the person IS shown this work** — its giver, closed by the same quit, has
      // not been told — so the sentence below is one a person reads on the first screen after a
      // relaunch, beside a rail that draws the child open.
      const band = world.host
        .stalledWorkForAPerson()
        .rows.filter((row) => row.owner === children[0])
      expect(band).toHaveLength(1)
      const said = stalledWorkSaid(band[0]!)
      // ⛔ **Measured before `692`: *"The conversation it was given to has ended."*** ⚑ **D-016c** —
      // the turn's cause, as its giver is told (the negative against *"has ended"* went with the stop
      // cause: no sentence says it now).
      expect(band[0]?.because).toBe('turn_interrupted')
      expect(said.toLowerCase()).toContain(ITS_TURN_WAS_STOPPED)
    })

    it('⚑ …and after a CRASH the band says what the crash did, which is then true (R34c)', async () => {
      const { children, leadTools } = await theFourOpen()
      await giveTo(leadTools, children[0], 'the work the crash interrupted')
      await crashAndRelaunch()

      const band = world.host
        .stalledWorkForAPerson()
        .rows.filter((row) => row.owner === children[0])
      expect(band).toHaveLength(1)
      // ⚑ No quit recorded anything, so the launch settled the work as restarted — and the child is
      // closed, reopenable, as it was before 692.
      expect(stalledWorkSaid(band[0]!)).toBe('The app restarted while it was open.')
      expect(listed(children[0]!)).toEqual({ running: 'not-running' })
    })

    it('⚑ a parent still gives work to its OWN child — as it could the running one', async () => {
      const { lead, children, leadTools } = await theFourOpen()
      // ⚑ **A give finds the giver's OWN conversation with that agent** by the parent its row names,
      // so this is the state where a start that forgot its parent would reach a NEW conversation
      // and the running child is not.
      // The control: the running child takes the parent's work.
      await giveTo(leadTools, children[0], 'the running one')
      await quitAndRelaunch()
      const tools = await personPresses(lead)

      // ⚑ **…and the give reaches the very child the quit left open** (`giveTo` checks the agent).
      await giveTo(tools, children[1], 'the one the quit stopped')
    })
  })
}
