import { expect, it, vi } from 'vitest'
import type { SessionMachine } from '../../../packages/runtime/src/internal/session-machine'
import { aServiceWorld } from './helpers/a-service-world'
import { reconcile } from './helpers/reconcile-and-deliver'
import { agentToolsFor } from '../src/main/runtime/agent-tools'

/** A model too new for the program it runs on: the giver hears what the person is told to do. */

it.each([
  ['codex', 'BroCrew', 'The fictional model requires a newer version of Codex.'],
  ['claude', 'Claude Code', 'fictional-fern needs newer Claude Code.'],
] as const)(
  'tells the giver of a %s conversation to update %s or choose another model',
  async (provider, outdated, said) => {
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
      const machine = (handle as unknown as { machine: SessionMachine }).machine
      machine.completeTurn(
        'failed',
        `turn failed: ${said}`,
        undefined,
        undefined,
        { refusedOver: 'version', outdated },
        { message: said },
      )
      const heard = () => world.sent.filter((sent) => sent.as === 'giver').map((sent) => sent.words)
      await vi.waitFor(async () => {
        await reconcile(host, given.owner, giver)
        expect(heard().join('\n')).toContain(
          `couldn't run: ${said} Choose another model or update ${outdated}, then send again.`,
        )
      })
      expect(heard().join('\n')).not.toContain('Check its status and settings')
    } finally {
      release()
      await world.cleanUp()
    }
  },
)
