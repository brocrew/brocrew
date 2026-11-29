import { describe, expect, it } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { aMoveRequestFixture } from './helpers/move-request-world'

/**
 * Card 843: the person archives a worker that holds a piece of work. Its giver is told the work is
 * not being worked on, once, whether or not the worker had a question to the person open. That
 * question stays off Waiting on you while the worker is archived (W1, 29 Nov: option B).
 */
describe('the person archives a worker that holds a piece of work', () => {
  const move = aMoveRequestFixture()

  it.each([false, true] as const)(
    'its giver is told once, with a question to the person open: %s',
    async (withQuestion) => {
      const { world, host, source } = move()
      const given = await world.gives(host, source, 'target')
      if (!given.ok) throw new Error(given.refusal.reason)
      const worker = given.owner
      await new Promise((resolve) => setTimeout(resolve, 300))
      let question = ''
      if (withQuestion) {
        const asked = await host.raiseAQuestion(
          {
            piece: given.label,
            question: 'Which fictional date?',
            options: ['Monday'],
            who: 'a-person',
            agent: null,
          },
          { ownerId: agentCallerId(worker) },
        )
        if (!asked.ok) throw new Error(asked.refusal.reason)
        question = asked.question
      }
      expect((await host.archiveConversation(worker)).done).toBe(true)
      const told = () =>
        world
          .ledger(source)
          .filter((event) => event.type === 'work_stall_told' && event.piece === given.piece)
      await expect.poll(() => told().length, { timeout: 3000 }).toBe(1)
      expect(
        JSON.stringify([world.ledger(source), world.store.messagesWaitingIn(source)]),
      ).toContain('is not being worked on')
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(told()).toHaveLength(1)
      if (withQuestion) expect(JSON.stringify(await host.personsQueue())).not.toContain(question)
    },
  )

  it('a question to its giver open: the piece still waits on that answer, and nobody is told it stalled', async () => {
    const { world, host, source } = move()
    const given = await world.gives(host, source, 'target')
    if (!given.ok) throw new Error(given.refusal.reason)
    const worker = given.owner
    await new Promise((resolve) => setTimeout(resolve, 300))
    const asked = await host.raiseAQuestion(
      {
        piece: given.label,
        question: 'Which fictional date?',
        options: ['Monday'],
        who: 'the-parent',
        agent: null,
      },
      { ownerId: agentCallerId(worker) },
    )
    if (!asked.ok) throw new Error(asked.refusal.reason)
    expect((await host.archiveConversation(worker)).done).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(
      world
        .ledger(source)
        .filter((event) => event.type === 'work_stall_told' && event.piece === given.piece),
    ).toHaveLength(0)
  })
})
