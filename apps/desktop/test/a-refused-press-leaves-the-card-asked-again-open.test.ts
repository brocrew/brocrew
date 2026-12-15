import { describe, expect, it } from 'vitest'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { isAwaitingAnswer } from '../src/renderer/src/lib/transcript'
import type { ProviderAnswerAck } from '../src/shared/runtime-ipc'
import { PENDING } from './helpers/queue-fixtures'
import { deferred } from './helpers/test-timing'
import { fakeBridge } from './lib/session-store-double'

/**
 * A press is refused because the card it was made on is gone, and meanwhile the provider asked
 * again under the same id. The refusal is about the earlier card, so the card now under that id
 * keeps its buttons and is not marked sent.
 */

const NO_LONGER_WAITING = 'the agent is no longer waiting for an answer to this'
const ID = 'number:901'
const asked = { ...PENDING[1]!.event, id: ID }

describe('a refused press on an earlier card', () => {
  const aPressHeld = async (askAgain: boolean) => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const sessionId = (await store.create({ provider: 'codex' })) ?? ''
    bridge.__emit(sessionId, 0, asked, 1_000)
    const reply = deferred<ProviderAnswerAck>()
    bridge.respondPermission = () => reply.promise
    const pressing = store.respondPermission(sessionId, ID, { outcome: 'allow' }, 0)
    expect(store.get(sessionId)?.requests.get(ID)?.sent).toBe(true)
    if (askAgain) bridge.__emit(sessionId, 1, asked, 2_000)
    reply.resolve({ outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false })
    await pressing
    const record = store.get(sessionId)!
    const itemId = record.control.requestItems.get(ID)
    const card = record.control.items.find((item) => item.id === itemId)
    if (card?.kind !== 'permission') throw new Error('no permission card under that id')
    return { card, draft: record.requests.get(ID) }
  }

  it('leaves the card asked again open and not sent', async () => {
    const { card, draft } = await aPressHeld(true)
    expect(card.at).toBe(2_000)
    expect(card.note).toBeNull()
    expect(card.refused).toBeNull()
    expect(isAwaitingAnswer(card)).toBe(true)
    expect(draft).toBeUndefined()
  })

  it('still settles the card it was made on', async () => {
    const { card, draft } = await aPressHeld(false)
    expect(card.at).toBe(1_000)
    expect(card.note).toBe(NO_LONGER_WAITING)
    expect(isAwaitingAnswer(card)).toBe(false)
    expect(draft?.sent).toBe(false)
  })
})
