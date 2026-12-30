import { afterEach, expect, it, vi } from 'vitest'
import { voiceRecorder } from '../../src/renderer/src/lib/voice-recorder'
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
  return () => given.every((s) => s.getTracks().every((t) => t.readyState === 'ended'))
}

function recorder() {
  const take = vi.fn<(recording: Blob) => void>()
  const bridge = voiceRecorder(
    () => take,
    async () => true,
    async () => {},
  )
  const states: VoiceState[] = []
  bridge.onState((state) => states.push(state))
  const listening = () => expect.poll(() => states.some((s) => s.phase === 'listening')).toBe(true)
  return { bridge, take, listening }
}
const id = () => crypto.randomUUID()

it('records 0.2 s more after Stop, and a second Stop changes nothing', async () => {
  const closed = microphone()
  const r = recorder()
  const one = id()
  const result = r.bridge.start(one)
  await r.listening()
  let stoppedAt = 0
  const stop = MediaRecorder.prototype.stop
  const stops = vi.spyOn(MediaRecorder.prototype, 'stop').mockImplementation(function (
    this: MediaRecorder,
  ) {
    stoppedAt = performance.now()
    stop.call(this)
  })
  const pressed = performance.now()
  await r.bridge.stop(one)
  await r.bridge.stop(one)
  expect(await result).toEqual({ ok: true, text: '' })
  expect(stoppedAt - pressed).toBeGreaterThanOrEqual(190)
  expect(stoppedAt - pressed).toBeLessThan(1_000)
  expect(stops).toHaveBeenCalledOnce()
  expect(r.take).toHaveBeenCalledOnce()
  expect(closed()).toBe(true)
})

it('throws everything away when Cancel comes in the 0.2 s after Stop', async () => {
  const closed = microphone()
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
  expect(closed()).toBe(true)
})
