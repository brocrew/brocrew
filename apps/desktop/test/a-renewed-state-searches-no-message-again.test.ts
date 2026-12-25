import { expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { useMessagePaths } from '../src/renderer/src/composables/useMessagePaths'

/** Every message on the screen is searched for paths again whenever what it is given is new. */
it('gives the messages something new only once their server goes away or is back', () => {
  const record = reactive({ sessionId: 'sess_1', meta: { liveness: { state: 'live' } } })
  const here = useMessagePaths(
    () => record.sessionId,
    () => ({ resolve: vi.fn(), reveal: vi.fn(), open: null }),
    { away: () => record.meta.liveness.state === 'disconnected' },
  )
  const stands = (state: string) => {
    record.meta = { ...record.meta, liveness: { state } }
    return here.value
  }
  const first = here.value
  for (const state of ['live', 'silent', 'live']) expect(stands(state)).toBe(first)
  const away = stands('disconnected')
  expect(away).not.toBe(first)
  expect(stands('disconnected')).toBe(away)
  // Back: what could not be answered meanwhile is asked again.
  expect(stands('live')).not.toBe(away)
})
