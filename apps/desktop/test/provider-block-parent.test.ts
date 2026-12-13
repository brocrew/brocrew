import { expect, it, vi } from 'vitest'
import type { SessionMachine } from '../../../packages/runtime/src/internal/session-machine'
import { aServiceWorld } from './helpers/a-service-world'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { answerOn } from './helpers/call-tool'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { WorkReconciler } from '../src/main/runtime/work-reconciliation'

async function reconcile(host: RuntimeHost, holder: string, giver: string) {
  const lane = host as unknown as {
    workReconciler: WorkReconciler
    deliveryAndWindow: {
      afterWhatArrivedFirst<T>(owner: string, deliver: () => Promise<T>): Promise<T>
    }
  }
  await lane.workReconciler.run(new Set([holder]))
  await lane.deliveryAndWindow.afterWhatArrivedFirst(giver, async () => undefined)
}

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
    const world = aServiceWorld()
    let release!: () => void
    world.turnsWait = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      world.anAgent('giver', 'normal')
      world.anAgent('helper', 'normal', provider)
      const host = world.aHost()
      const giver = await world.aPersonOpens(host, 'giver')
      const given = await world.gives(host, giver, 'helper')
      if (!given.ok) throw new Error('The fictional give was refused.')
      const handle = world.handleOf('helper')
      await vi.waitFor(() => expect(handle.status()).toBe('working'))
      if (closed) await host.close(giver, world.window)
      const machine = (handle as unknown as { machine: SessionMachine }).machine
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
