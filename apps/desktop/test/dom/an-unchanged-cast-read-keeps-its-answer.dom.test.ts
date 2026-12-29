import { beforeEach, expect, it } from 'vitest'
import { toRaw, watch } from 'vue'
import { runtime, changed, installRuntimeScreenFixture } from './runtime-screen-fixture'
import { useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { idlePanel } from './sub-agents-idle-fixture'
import { drawnReady } from './drawn'
import { openPanel } from './conversation-panel-screen'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)

it('a re-read with nothing new keeps the cast’s answer, so nothing that reads it wakes', async () => {
  // Every read carries a new stamp, as the host's reads do.
  let at = 0
  let children = 1
  let answeredAt = 0
  runtime.whoCalledWhom.mockImplementation(async () => ({
    ...idlePanel(children).reading.read,
    conversation: 'fictional-source',
    readAt: (answeredAt = ++at),
  }))
  runtime.whatIsBeingDone.mockImplementation(async () => ({ readAt: ++at, conversations: [] }))
  const screen = await openPanel(RuntimeScreen)
  await expect.poll(() => screen.all('drawer-tab-open').length).toBe(1)
  screen.q('drawer-tab-open').click()
  const cast = useWhoCalledWhom()
  await expect.poll(() => screen.all('cast-sub-agents').length).toBe(1)
  await expect.poll(() => cast.reading.value?.atWork ?? null).not.toBeNull()
  await drawnReady()

  const before = toRaw(cast.reading.value)
  const woken: string[] = []
  const stop = [
    watch(cast.reading, () => woken.push('reading')),
    watch(cast.loadingFor, () => woken.push('loadingFor')),
    watch(cast.processMemory, () => woken.push('processMemory')),
  ]
  const asked = runtime.whatIsBeingDone.mock.calls.length
  changed({ what: 'work' })
  await expect.poll(() => runtime.whatIsBeingDone.mock.calls.length).toBeGreaterThan(asked)
  await drawnReady()
  expect(toRaw(cast.reading.value)).toBe(before)
  expect(woken).toEqual([])
  // The kept answer carries the first read's stamp; the newest answered read is later.
  expect(cast.reading.value?.read.readAt).toBeLessThan(answeredAt)

  // A refresh that fails then keeps the cards, aged from the newest read that answered.
  runtime.whoCalledWhom.mockRejectedValueOnce(new Error('fictional read refused'))
  changed({ what: 'work' })
  await expect.poll(() => cast.reading.value?.answered).toBe(false)
  expect(cast.reading.value?.read.readAt).toBe(answeredAt)
  await expect.poll(() => screen.all('cast-sub-agents').length).toBe(1)

  // A read that does find something new is drawn.
  children = 2
  changed({ what: 'work' })
  await expect
    .poll(() => screen.q('cast-sub-agents').querySelector('.count')?.textContent)
    .toBe('(2)')
  expect(woken).toContain('reading')
  for (const unwatch of stop) unwatch()
})
