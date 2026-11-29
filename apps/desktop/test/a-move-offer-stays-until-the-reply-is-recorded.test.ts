import { describe, expect, it } from 'vitest'
import { aMoveRequestFixture } from './helpers/move-request-world'

describe('a move offer is closed by a reply only once the reply is recorded', () => {
  const move = aMoveRequestFixture()

  it.each([
    ['message_queued', false],
    ['user_turn', true],
  ] as const)(
    'a reply whose %s row cannot be written leaves the offer open',
    async (rowType, idle) => {
      const { world, host, source, offer } = move()
      const requestId = await offer()
      if (idle) {
        const pending = world
          .ledger(source)
          .slice()
          .reverse()
          .find((one) => one.type === 'permission_request')
        if (pending?.type !== 'permission_request') throw new Error('No fake card to settle')
        await host.respondPermission(source, pending.id, { outcome: 'deny' }, world.window)
      }
      const stateOf = () =>
        world.store.routedRequestsOf(source).find((one) => one.requestId === requestId)?.state
      expect(stateOf()).toBe('open')
      world.db.exec(`CREATE TEMP TRIGGER fictional_full BEFORE INSERT ON events
        WHEN NEW.type = '${rowType}'
        BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
      let sendFailed = false
      try {
        await host.send(source, 'No, keep it here and also check the dates.', world.window)
      } catch {
        sendFailed = true
      }
      world.db.exec('DROP TRIGGER fictional_full')
      // The offer is open exactly when the reply was not taken.
      expect({ sendFailed, offerOpen: stateOf() === 'open' }).toEqual({
        sendFailed,
        offerOpen: sendFailed,
      })
    },
  )
})
