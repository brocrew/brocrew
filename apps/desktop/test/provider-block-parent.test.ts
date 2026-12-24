import { expect, it, vi } from 'vitest'
import { givenWorkAtItsTurn, reconcile } from './helpers/given-work-at-its-turn'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { answerOn } from './helpers/call-tool'

const reason = 'The fictional request was declined. Try rephrasing your request.'

it.each([
  ['claude', false, false],
  ['codex', false, false],
  ['claude', true, false],
  ['codex', true, false],
  ['claude', false, true],
  ['codex', false, true],
  ['claude', true, true],
  ['codex', true, true],
  ['claude', false, 'invalid'],
  ['codex', false, 'invalid'],
  ['claude', true, 'invalid'],
  ['codex', true, 'invalid'],
] as const)(
  'tells the giver that its %s turn was blocked, with its window closed: %s; usage limited: %s',
  async (provider, closed, limited) => {
    const { world, host, giver, given, machine, release } = await givenWorkAtItsTurn(provider)
    try {
      if (closed) await host.close(giver, world.window)
      const limit = limited
        ? {
            provider,
            window: 'fictional-window',
            resetsAt: limited === 'invalid' ? 8640000000000001 : Date.UTC(2030, 0, 1),
          }
        : undefined
      machine.completeTurn('failed', reason, limit, undefined, {
        blocked: {
          because: 'blocked-by-provider',
          reason,
          message: `Fictional service blocked this message: ${reason}`,
        },
      })
      await vi.waitFor(() =>
        expect(world.sent.some((sent) => sent.as === 'giver' && sent.words.includes(reason))).toBe(
          true,
        ),
      )
      const notice = world.sent.find(
        (sent) => sent.as === 'giver' && sent.words.includes(reason),
      )!.words
      expect(notice).toContain('ended because the provider blocked the message')
      expect(notice).not.toContain("couldn't run")
      if (limited)
        expect(notice).toContain(
          limited === 'invalid'
            ? 'Usage limit reached; reset time not supplied.'
            : 'Usage limit reached; resets at 2030-01-01T00:00:00.000Z.',
        )
      const read = await answerOn(agentToolsFor(host, giver), 'get_agent_status', {
        agent: given.owner,
      })
      expect(read.text).toContain('ended because the provider blocked the message')
      if (limited)
        expect(read.text).toContain(
          limited === 'invalid' ? 'reset time not supplied' : '2030-01-01T00:00:00.000Z',
        )
      expect(read.structured).toHaveProperty('provider_turn_failures', [
        expect.objectContaining({
          failure: expect.objectContaining({
            because: 'blocked-by-provider',
            message: reason,
            ...(limit === undefined ? {} : { limit }),
          }),
        }),
      ])
      const told = () => world.sent.filter((sent) => sent.as === 'giver')
      await reconcile(host, given.owner, giver)
      expect(told()).toHaveLength(1)
      release()
      await host.closeAll()
      const restored = world.aHost()
      const reread = await answerOn(agentToolsFor(restored, giver), 'get_agent_status', {
        agent: given.owner,
      })
      expect(reread.text).toContain('ended because the provider blocked the message')
      if (limited)
        expect(reread.text).toContain(
          limited === 'invalid' ? 'reset time not supplied' : '2030-01-01T00:00:00.000Z',
        )
      expect(reread.structured).toHaveProperty('provider_turn_failures', [
        expect.objectContaining({
          failure: expect.objectContaining({
            because: 'blocked-by-provider',
            message: reason,
            ...(limit === undefined ? {} : { limit }),
          }),
        }),
      ])
      await reconcile(restored, given.owner, giver)
      expect(told()).toHaveLength(1)
    } finally {
      release()
      await world.cleanUp()
    }
  },
)
