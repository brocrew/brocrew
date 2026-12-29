import { afterEach, expect, it, vi } from 'vitest'
import { voiceRecorder, type Hearing } from '../../src/renderer/src/lib/voice-recorder'
import type { VoiceState } from '../../src/shared/voice'

afterEach(() => {
  vi.restoreAllMocks()
})

/** A made-up voice as the microphone; every stream it gave, to see that each was closed. */
function microphone() {
  const audio = new AudioContext()
  const tone = audio.createOscillator()
  const out = audio.createMediaStreamDestination()
  tone.connect(out)
  tone.start()
  const given: MediaStream[] = []
  vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(async () => {
    const stream = out.stream.clone()
    given.push(stream)
    return stream
  })
  const closed = () => given.every((s) => s.getTracks().every((t) => t.readyState === 'ended'))
  return { given, closed }
}

function recorder(allowed: (ask: boolean) => Promise<boolean> = async () => true) {
  const take = vi.fn<Hearing['take']>()
  const soFar = vi.fn<NonNullable<Hearing['soFar']>>(async () => 'Purple')
  const ask = vi.fn(allowed)
  const bridge = voiceRecorder(
    () => ({ take, soFar }),
    ask,
    async () => {},
  )
  const states: (VoiceState & { at: number })[] = []
  bridge.onState((state) => states.push({ ...state, at: performance.now() }))
  const listening = () => expect.poll(() => states.some((s) => s.phase === 'listening')).toBe(true)
  return { bridge, take, soFar, ask, states, listening }
}
const id = () => crypto.randomUUID()

it('tells whether the microphone is allowed already without asking anybody', async () => {
  const r = recorder(async (ask) => ask)
  expect(await r.bridge.isAllowed!()).toBe(false)
  expect(r.ask).toHaveBeenCalledExactlyOnceWith(false)
})

it('records 0.2 s more after Stop, and from Stop on no longer says it listens', async () => {
  const mic = microphone()
  const r = recorder()
  const one = id()
  const result = r.bridge.start(one)
  await r.listening()
  await new Promise((resolve) => setTimeout(resolve, 300))
  const stops = vi.spyOn(MediaRecorder.prototype, 'stop')
  const pressed = performance.now()
  await r.bridge.stop(one)
  // A second press changes nothing.
  await r.bridge.stop(one)
  expect(await result).toEqual({ ok: true, text: '' })
  expect(stops).toHaveBeenCalledOnce()
  expect(r.take).toHaveBeenCalledOnce()
  expect(r.states.filter((s) => s.at >= pressed && s.phase === 'listening')).toEqual([])
  expect(mic.closed()).toBe(true)
})

it('measures the 0.2 s after Stop from the press', async () => {
  microphone()
  const r = recorder()
  const one = id()
  const result = r.bridge.start(one)
  await r.listening()
  let stoppedAt = 0
  const stop = MediaRecorder.prototype.stop
  vi.spyOn(MediaRecorder.prototype, 'stop').mockImplementation(function (this: MediaRecorder) {
    stoppedAt = performance.now()
    stop.call(this)
  })
  const pressed = performance.now()
  await r.bridge.stop(one)
  await result
  expect(stoppedAt - pressed).toBeGreaterThanOrEqual(190)
  expect(stoppedAt - pressed).toBeLessThan(1_000)
})

it('throws everything away when Cancel comes in the 0.2 s after Stop', async () => {
  const mic = microphone()
  const r = recorder()
  const one = id()
  const result = r.bridge.start(one)
  await r.listening()
  await r.bridge.stop(one)
  await new Promise((resolve) => setTimeout(resolve, 50))
  await r.bridge.cancel(one)
  expect(await result).toEqual({ ok: false, error: 'cancelled' })
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(r.take).not.toHaveBeenCalled()
  expect(mic.closed()).toBe(true)
})

it('closes the microphone and keeps and sends nothing when a start is cancelled at once, again and again', async () => {
  const mic = microphone()
  const r = recorder()
  for (const after of [0, 20, 80, 150, 300, 330]) {
    const one = id()
    const result = r.bridge.start(one)
    await new Promise((resolve) => setTimeout(resolve, after))
    await r.bridge.cancel(one)
    expect(await result).toEqual({ ok: false, error: 'cancelled' })
  }
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  expect(r.take).not.toHaveBeenCalled()
  expect(r.soFar).not.toHaveBeenCalled()
  expect(mic.given.length).toBeGreaterThan(0)
  expect(mic.closed()).toBe(true)
})

it('lets a Stop before it records change nothing, and Stop work once it listens', async () => {
  microphone()
  let allow!: (yes: boolean) => void
  const take = vi.fn<Hearing['take']>()
  const bridge = voiceRecorder(
    () => ({ take }),
    () => new Promise((resolve) => (allow = resolve)),
    async () => {},
  )
  const states: VoiceState[] = []
  bridge.onState((state) => states.push(state))
  const one = id()
  const result = bridge.start(one)
  await bridge.stop(one)
  allow(true)
  await expect.poll(() => states.some((s) => s.phase === 'listening')).toBe(true)
  await bridge.stop(one)
  expect(await result).toEqual({ ok: true, text: '' })
  expect(take).toHaveBeenCalledOnce()
})
