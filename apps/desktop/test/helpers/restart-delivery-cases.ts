import type { RestartWorld } from '../lib/restart-world'

import { waitFor } from '../lib/f093-host'
import { callOn } from './call-tool'
import { describe, expect, it } from 'vitest'
import type { AgentToolset } from '@brobot2/runtime'
import { agentCallerId } from '../../src/main/runtime/agent-tools'

export function registerRestartDeliveryCases(world: RestartWorld): void {
  const {
    theFourOpen,
    quitAndRelaunch,
    listed,
    personPresses,
    crashAndRelaunch,
    lastToolset,
    letItSettle,
    ledger,
    answered,
    giveTo,
  } = world

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §4 · across more than one restart
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§4 · a second quit, and a crash after a start', () => {
    it('⚑ a second quit while they are still unspoken-to lists them the same, and starts nothing', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const before = world.launched.length
      await quitAndRelaunch()
      for (const id of [lead, ...children]) {
        expect(listed(id), id).toEqual({ running: 'not-running' })
      }
      expect(world.launched.length - before).toBe(0)
    })

    it('⚑ one that was started and then crashed is listed as the ones nobody spoke to — nothing runs any', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      await personPresses(lead)
      crashAndRelaunch()
      expect(listed(lead)).toEqual({ running: 'not-running' })
      for (const id of children) {
        expect(listed(id), id).toEqual({ running: 'not-running' })
      }
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §5 · the walls a message meets before it starts anything
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§5 · the walls come before the start', () => {
    it('🔴 a caller that is NOT its parent is shown it and starts it — as for the running one', async () => {
      const { children } = await theFourOpen()
      const { sessionId: neighbour } = await world.host.createSession(
        { provider: 'claude', profileId: 'neighbour', approvalMode: 'ask', cwd: world.root },
        world.window,
      )
      const neighbourTools = lastToolset()
      const listedBy = async (tools: AgentToolset): Promise<string[]> =>
        ((await callOn(tools, 'list_agents', {})).agents as { agent: string }[]).map(
          (card) => card.agent,
        )
      expect(await listedBy(neighbourTools)).toEqual(expect.arrayContaining(children))
      await quitAndRelaunch()
      const tools = await personPresses(neighbour)
      const before = world.launched.length

      expect(await listedBy(tools)).toEqual(expect.arrayContaining([neighbour, ...children]))
      expect(await callOn(tools, 'get_agent_status', { agent: children[0] })).toMatchObject({
        outcome: 'ok',
        agent: { state: 'idle' },
      })
      const interrupted = await callOn(tools, 'interrupt_agent', {
        agent: children[0],
        reason: 'not mine',
      })
      expect(interrupted).toMatchObject({ outcome: 'ok', asked: false })
      await letItSettle()
      expect(world.launched.length - before).toBe(0)
      expect(listed(children[0])).toEqual({ running: 'not-running' })

      // ⚑ **Its message starts exactly that child**, as it reached it while it ran.
      const said = await callOn(tools, 'message_agent', {
        agent: children[0],
        kind: 'note',
        text: 'hello',
      })
      expect(said, JSON.stringify(said)).toMatchObject({ outcome: 'ok', agent: children[0] })
      expect(world.launched.length - before).toBe(1)
    })

    it('⚑ the host door starts it for a caller that did not start it — asked directly, past every tool', async () => {
      const { children } = await theFourOpen()
      const { sessionId: neighbour } = await world.host.createSession(
        { provider: 'claude', profileId: 'neighbour', approvalMode: 'ask', cwd: world.root },
        world.window,
      )
      await quitAndRelaunch()
      await personPresses(neighbour)
      const before = world.launched.length
      await expect(
        world.host.queueMessage(
          children[0],
          'hello',
          { ownerId: agentCallerId(neighbour) },
          [],
          'work',
          {},
          'follow-up',
        ),
      ).resolves.toMatchObject({ outcome: 'sent' })
      expect(world.launched.length - before).toBe(1)
    })

    // ⛔ **`its parent re-sending work the child still holds is refused before any start` is gone
    // with its subject** (D-016): `agent-already-has-work-open` — the one-open-task rail — left the
    // product, and a give to a child the quit stopped is admitted and starts it.

    /**
     * ⚑ **D-017 · R1 — re-aimed: a message asks the rails a MESSAGE meets, and no launch rail.** ⛔
     * This measured the spawning switch refusing the parent's message, because the start it made was
     * asked the launch rails. ⚑ The one start door (`ensureRunning`) asks none: switching spawning
     * off stops NEW conversations, and a message to one that exists starts it.
     */
    it('a parent’s message reopens its child after the app restarts', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const leadTools = await personPresses(lead)
      const before = world.launched.length

      const said = await callOn(leadTools, 'message_agent', {
        agent: children[0],
        kind: 'note',
        text: 'are you there',
      })
      expect(said, JSON.stringify(said)).toMatchObject({ outcome: 'ok', agent: children[0] })
      expect(world.launched.length - before).toBe(1)
      expect(listed(children[0])).toEqual({ running: 'unwatched' })
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §6 · what crosses the quit with it, and what does not (R34's fourth bullet)
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§6 · plan mode, a held message, a question', () => {
    it('🔴 741 · plan mode is LEFT — a reopen after the quit does not resume planning (R99, corrected)', async () => {
      // ⛔ `692` wrote *"plan mode is KEPT — the row carries it, and the start replays it"*: its brief
      // asked what each thing does across the quit and to make it true, and the reopen replayed it
      // then. ⚑ R99 (corrected, `741`): *"a reopened conversation does NOT resume planning, whoever
      // started the plan"* — as the interactive CLI's own resume does not (measured, `740` K7).
      const { sessionId } = await world.host.createSession(
        {
          provider: 'claude',
          profileId: 'planner',
          approvalMode: 'ask',
          cwd: world.root,
          planMode: true,
        },
        world.window,
      )
      await quitAndRelaunch()
      expect(listed(sessionId)).toEqual({ running: 'not-running' })
      const resumed = await world.host.resumeSession(sessionId, world.window)
      expect(resumed.settings.planMode).toBe(false)
    })

    /**
     * ⚑ **D-017 · R3 — re-aimed: a HELD message survives the quit.** ⛔ This measured it given back
     * as text (`message_unqueued` · `abandoned`) by the quit's teardown. ⚑ A stop ends nothing now:
     * the quit writes nothing for it, its `message_queued` row stays open, and once the app is open
     * again the conversation is started for it (card 1902).
     */
    it('⚑ a HELD message survives the quit — nothing ends it, the conversation comes back open, and it goes by itself', async () => {
      const { sessionId } = await world.host.createSession(
        { provider: 'claude', profileId: 'holder', approvalMode: 'ask', cwd: world.root },
        world.window,
      )
      await world.host.send(sessionId, 'first', world.window)
      await waitFor(
        () => ledger(sessionId).some((event) => event.type === 'permission_request'),
        'the first turn to stop on a card',
      )
      const held = await world.host.queueMessage(sessionId, 'second, held', world.window)
      expect(held.outcome).toBe('queued')
      await quitAndRelaunch()

      expect(
        ledger(sessionId).some(
          (event) => event.type === 'message_unqueued' && event.text === 'second, held',
        ),
        'the quit ended the held words',
      ).toBe(false)
      // ⚑ …and a conversation the quit found mid-turn is one the quit closed.
      expect(listed(sessionId)).toEqual({ running: 'not-running' })

      // ⚑ **…and nobody has to press anything for them to go.**
      await waitFor(() => answered(sessionId, 'second, held'), 'the held words to be sent')
    })

    // ⚑ `726` · R92 — *"an ATTACHMENT it was handed is handed again when it starts"* was here: it
    // pinned that a reopen re-granted `ResumeOptions.handedPaths`, the carve-out out of
    // `protectedRoots`. R92 removed the protected roots, so a reopen has no grant to carry.

    it('🔴 D-009 · a QUESTION held for a person comes back after the quit — and so does the conversation that asked', async () => {
      const { children, leadTools } = await theFourOpen()
      const asker = children[2]
      const askerTools = lastToolset()
      const piece = await giveTo(leadTools, asker, 'pick one of the two')
      const asked = await callOn(askerTools, 'ask_question', {
        who_answers: 'a-person',
        piece,
        question: 'which of the two?',
      })
      expect(asked.outcome, JSON.stringify(asked)).toBe('ok')
      const theQuestion = (): number =>
        world.host.questionsForAPerson().rows.filter(
          (row) =>
            // ⛔ **The one the asker ADDRESSED to a person** — the Fake also parks each turn on a
            // permission card, and that card is a person's to answer too.
            row.request.askedBy === asker && row.request.went.is === 'the-person-the-asker-named',
        ).length
      expect(theQuestion(), 'the premise: a person is holding its question').toBe(1)
      await quitAndRelaunch()

      // 🔴 **D-009 · re-aimed: decision 4, *an open question survives a quit, as work does*.** ⛔ This
      // said *"Lost, and `661` says why: the words … live in memory, and an ending abandons it"* —
      // true until the words were read from the asker's own `question_asked` row and the launch
      // routed again what the quit's ending had abandoned (`reopenTheQuestionsAQuitLeftOpen`).
      // ⚑ **D-016 · ruling 14 took that launch sweep**, and the question still stands after the
      // quit: a stop ends nothing (D-017 · R3), so there is nothing for a launch to route again.
      expect(theQuestion()).toBe(1)
      expect(listed(asker)).toEqual({ running: 'not-running' })
    })
  })
}
