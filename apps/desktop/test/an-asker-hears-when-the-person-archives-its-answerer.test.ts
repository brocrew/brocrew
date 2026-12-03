import { describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { aMoveRequestFixture } from './helpers/move-request-world'

describe('an agent that asked another conversation hears when the person ends it', () => {
  const move = aMoveRequestFixture()

  it.each(['stops its turn', 'archives it'] as const)(
    'when the person %s before it answers',
    async (what) => {
      const { world, host, source, target } = move()
      const handle = world.handleOf('target')
      const turn = handle as unknown as {
        machine: { completeTurn(terminal: 'interrupted'): void }
        driveTurn(text: string, turnId: number): Promise<void>
      }
      vi.spyOn(turn, 'driveTurn').mockResolvedValue(undefined)
      vi.spyOn(handle, 'interrupt').mockImplementationOnce(async () => {
        turn.machine.completeTurn('interrupted')
      })
      const asked = await host.raiseAQuestion(
        {
          piece: null,
          question: 'Which fictional date?',
          options: [],
          who: 'an-agent',
          agent: target,
        },
        { ownerId: agentCallerId(source) },
      )
      if (!asked.ok) throw new Error(asked.refusal.reason)
      await expect.poll(() => world.sent.some((one) => one.as === 'target')).toBe(true)
      if (what === 'archives it') expect((await host.archiveConversation(target)).done).toBe(true)
      else await host.interrupt(target, world.window)
      const told = () =>
        JSON.stringify([world.ledger(source), world.store.messagesWaitingIn(source)]).includes(
          `before answering question ${asked.question}`,
        )
      await expect.poll(told, { timeout: 3000 }).toBe(true)
    },
  )
})
