import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { PauseAct } from '../../src/shared/runtime-ipc'
import PauseControls from '../../src/renderer/src/components/PauseControls.vue'
import { deferredRelease } from '../helpers/test-timing'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

/** The controls over a main that keeps the pause and records every press it is sent. */
async function controls(paused = false, stopped = Promise.resolve()) {
  let kept = paused
  const pause = vi.fn(async (what: PauseAct) => {
    if (what === 'pause' || what === 'stopTurns' || what === 'endProcesses') kept = true
    if (what === 'resume') kept = false
    if (what === 'stopTurns' || what === 'endProcesses') await stopped
    return kept
  })
  ;(window as unknown as { api: unknown }).api = { runtime: { pause } }
  const m = mount(PauseControls, {})
  await vi.waitFor(() => expect(pause).toHaveBeenCalledWith('read'))
  const sent = () => pause.mock.calls.map(([what]) => what).filter((what) => what !== 'read')
  const press = async (cy: string) => {
    m.q(cy).focus()
    m.q(cy).click()
    await nextTick()
  }
  return { m, sent, press }
}

const ARMED = 'Press again to confirm.'

it('Pause acts only on its second press, and says so on the button', async () => {
  const { m, sent, press } = await controls()
  await press('pause')
  expect(sent()).toEqual([])
  expect(m.q('pause').textContent?.trim()).toBe(ARMED)
  await press('pause')
  await vi.waitFor(() => expect(sent()).toEqual(['pause']))
  expect(m.q('pause').textContent?.trim()).toBe('Paused')
})

it('Stop now acts only on its second press, with the hint Emergency stop gives', async () => {
  const { m, sent, press } = await controls()
  await press('stop-now')
  expect(sent()).toEqual([])
  expect(m.q('stop-now').textContent).toContain(ARMED)
  await press('stop-now')
  await vi.waitFor(() => expect(sent()).toEqual(['stopTurns']))
})

it('Emergency stop acts only on its second press', async () => {
  const { m, sent, press } = await controls()
  await press('emergency-stop')
  expect(sent()).toEqual([])
  expect(m.q('emergency-stop').textContent).toContain(ARMED)
  await press('emergency-stop')
  await vi.waitFor(() => expect(sent()).toEqual(['endProcesses']))
})

it.each(['stop-now', 'emergency-stop'])(
  '%s says that it stops until every agent has stopped, and then that all is paused',
  async (cy) => {
    const stopped = deferredRelease()
    const { m, sent, press } = await controls(false, stopped.promise)
    await press(cy)
    await press(cy)
    expect(sent()).toHaveLength(1)
    expect(m.q('pause').textContent?.trim()).toBe('Stopping…')
    expect(m.q('pause').getAttribute('aria-pressed')).toBe('true')
    stopped.release()
    await vi.waitFor(() => expect(m.q('pause').textContent?.trim()).toBe('Paused'))
  },
)

it('a press on another stop arms that one instead, and leaving Pause disarms it', async () => {
  const { m, sent, press } = await controls()
  await press('stop-now')
  await press('emergency-stop')
  expect(sent()).toEqual([])
  expect(m.q('stop-now').textContent).not.toContain(ARMED)
  expect(m.q('emergency-stop').textContent).toContain(ARMED)

  await press('pause')
  expect(m.q('emergency-stop').textContent).not.toContain(ARMED)
  m.q('pause-more').focus()
  await nextTick()
  expect(m.q('pause').textContent?.trim()).toBe('Pause')
  await press('pause')
  expect(sent()).toEqual([])
})

it('Resume still acts on one press', async () => {
  const { sent, press } = await controls(true)
  await press('pause')
  await vi.waitFor(() => expect(sent()).toEqual(['resume']))
})
