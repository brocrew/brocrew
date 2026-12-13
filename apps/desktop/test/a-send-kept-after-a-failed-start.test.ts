import { describe, expect, it } from 'vitest'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { fakeBridge } from './lib/session-store-double'

/**
 * # Card 103 · a person's words kept when the start they caused failed
 *
 * ⚑ Núria's decision (W4.1430.195.351): the host keeps the words once, for the conversation's next
 * start, and answers `kept` with the start's own reason. The window then treats the send as done —
 * the held words are the one copy, so the draft clears — and says why on the conversation's
 * existing failure line.
 */
const WHY = 'resume failed: once'

describe('card 103 · a send kept after a failed start', () => {
  it.each(['now', 'interrupt'] as const)(
    'a %s send answered kept clears the draft and shows the start’s reason',
    async (intent) => {
      const bridge = fakeBridge()
      const kept = async () => ({ kept: { messageId: 'qm_kept', why: WHY } })
      bridge.send = kept
      bridge.sendInterrupting = kept
      const store = createSessionStore(bridge)
      const id = (await store.create({ provider: 'claude' })) ?? ''

      // ⚑ `true` is what clears the composer: the words are not handed back.
      expect(await store.send(id, 'words for a stopped conversation', intent)).toBe(true)
      expect(store.get(id)?.error).toBe(WHY)
      store.dispose()
    },
  )

  it('⚑ control: a send that went shows no failure', async () => {
    const store = createSessionStore(fakeBridge())
    const id = (await store.create({ provider: 'claude' })) ?? ''
    expect(await store.send(id, 'words that went')).toBe(true)
    expect(store.get(id)?.error ?? null).toBeNull()
    store.dispose()
  })
})
