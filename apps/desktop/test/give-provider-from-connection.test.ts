import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { aServiceWorld } from './helpers/a-service-world'

it.each(['normal', 'service'] as const)(
  'starts a %s conversation on the provider of the connection the give names',
  async (kind) => {
    const world = aServiceWorld()
    try {
      world.anAgent('caller', 'normal', 'claude')
      world.anAgent('room-booker', kind, 'claude')
      const host = world.aHost()
      const caller = await world.aPersonOpens(host, 'caller')
      const given = await world.gives(host, caller, 'room-booker', {
        connectionId: 'codex:sign-in',
        model: 'fake-codex-a',
      })

      if (!given.ok) throw new Error(given.refusal.reason)
      expect(given.runsOn).toMatchObject({ provider: 'codex', model: 'fake-codex-a' })
      expect(world.store.recordedOne(given.owner)?.provider).toBe('codex')
      expect(world.store.connectionOf(given.owner)).toBe('codex:sign-in')
      expect(world.store.providerOf('room-booker')).toBe('claude')
      await vi.waitFor(() => {
        expect(world.startedIn).toContain(
          join(world.folder, 'provider-homes', 'room-booker', 'codex'),
        )
        expect(world.sent).toContainEqual(
          expect.objectContaining({ as: 'room-booker', model: 'fake-codex-a' }),
        )
      })
    } finally {
      await world.cleanUp()
    }
  },
)
