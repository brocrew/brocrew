import { RecordingSink } from './lib/host-fixture'
import { describe, expect, it } from 'vitest'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { hostReceivingProviderEvents } from './lib/host-receiving-provider-events'

/**
 * # ⚑ F062 · the host hands a window that takes a running conversation back what it knew
 *
 * A page of the ledger can begin after the `status` that opened the running turn, so a window that
 * folds it alone reads `idle` while the turn runs. The host therefore hands over, on an `attached`
 * hand-over, `asHandedOver: { status, told }` — what its own tracker knew as of the page's last
 * row. ⚠️ The renderer's half is `session-store.test.ts`; this is the host's.
 */

describe('F062 · what the host hands over beside the page', () => {
  const world = hostReceivingProviderEvents('brobot2-passing-')
  const { emit } = world

  it('🔴 a reload is handed the status and the activity the host was told, beside the page', async () => {
    const { sessionId } = await world.host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: world.userData },
      world.window,
    )
    await emit({ type: 'status', state: 'working' })
    await emit({ type: 'activity', phase: 'tool', detail: 'Bash' })

    const [attached] = world.host.attachOpenSessions(world.window)
    expect(attached?.sessionId).toBe(sessionId)
    expect(attached?.handover).toBe('attached')
    expect(attached?.asHandedOver).toEqual({
      status: 'working',
      told: { said: 'an-activity', phase: 'tool', detail: 'Bash' },
    })
  })

  it('⚑ …and as of the last row: a status that ends the work takes the activity with it', async () => {
    await world.host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: world.userData },
      world.window,
    )
    await emit({ type: 'status', state: 'working' })
    await emit({ type: 'activity', phase: 'tool', detail: 'Bash' })
    await emit({ type: 'status', state: 'idle' })

    const [attached] = world.host.attachOpenSessions(world.window)
    expect(attached?.asHandedOver?.status).toBe('idle')
    expect(attached?.asHandedOver?.told).toMatchObject({ said: 'nothing' })
  })

  it('⛔ a conversation asks nothing of a window that does not own it', async () => {
    await world.host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: world.userData },
      world.window,
    )
    const stranger = new RecordingSink(sinkOwnerId({ id: 2 }))
    expect(world.host.attachOpenSessions(stranger)).toEqual([])
  })
})
