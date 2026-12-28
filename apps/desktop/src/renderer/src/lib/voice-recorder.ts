import type { VoiceBridge, VoiceError, VoiceResult, VoiceState } from '../../../shared/voice'

const SOUND = 'audio/webm;codecs=opus'
/** How long the recorder goes on after Stop: the last word often ends after the press. */
const AFTER_STOP = 200

/** How often the loudness is measured. */
const LOUDNESS_EVERY = 100
/** How long after the last words so far came back the next try goes. */
const SO_FAR_EVERY = 2_000
/** Words so far only in the first part of a recording: each try sends all of it again. */
const SO_FAR_FOR = 20_000

/** Where one recording goes. */
export interface Hearing {
  /** The whole recording, after Stop: whoever gets it sees to its text. */
  take(recording: Blob): void
  /**
   * The words in the recording so far, or null. Left out, nothing goes before Stop. Cancelled by
   * `signal`.
   */
  soFar?: (recording: Blob, signal: AbortSignal) => Promise<string | null>
}

interface Dictating {
  readonly id: string
  readonly end: (result: VoiceResult) => void
  /** Stop, Cancel or the end of the recording: no words so far after it. */
  readonly over: AbortController
  recorder?: MediaRecorder
}

function refusedBy(error: unknown): VoiceError {
  const name = error instanceof DOMException ? error.name : ''
  return name === 'NotAllowedError' ? 'microphone' : 'audio'
}

/** From 0 for -60 dB or less to 1 for the loudest sound there is. */
function loudness(samples: Float32Array): number {
  let sum = 0
  for (const sample of samples) sum += sample * sample
  const decibels = 10 * Math.log10(sum / samples.length || 1e-12)
  return Math.min(1, Math.max(0, (decibels + 60) / 60))
}

/**
 * The window's own recorder, as a way to dictate: from the press on the microphone until Stop. The
 * recording goes where `begin` says as it starts, which sees to its text, so the result here has
 * none. While it listens it tells how loud the voice is, and the words so far where they are
 * wanted.
 */
export function voiceRecorder(
  begin: () => Hearing,
  /** Whether the person allows the microphone, once they have answered. */
  allowed: () => Promise<boolean>,
  openSettings: VoiceBridge['openSettings'],
): VoiceBridge {
  const listeners = new Set<(state: VoiceState) => void>()
  let running: Dictating | undefined

  async function start(id: string): Promise<VoiceResult> {
    if (running) return { ok: false, error: 'busy' }
    let end!: (result: VoiceResult) => void
    const ended = new Promise<VoiceResult>((resolve) => {
      end = resolve
    })
    const over = new AbortController()
    const one: Dictating = { id, end, over }
    running = one
    const stillThis = (): boolean => running === one
    const hearing = begin()
    let sound: MediaStream | undefined
    let audio: AudioContext | undefined
    let meter: ReturnType<typeof setInterval> | undefined
    try {
      // Cancel can come while the person still answers the question for the microphone.
      if (!(await allowed())) return { ok: false, error: 'microphone' }
      if (!stillThis()) return await ended
      sound = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!stillThis()) return await ended
      const parts: Blob[] = []
      const recorder = new MediaRecorder(sound, { mimeType: SOUND })
      one.recorder = recorder
      let gathered: (() => void) | undefined
      recorder.addEventListener('dataavailable', ({ data }) => {
        parts.push(data)
        gathered?.()
      })
      // Also after an error or when the microphone is unplugged: what was said until then counts.
      recorder.addEventListener('stop', () => {
        over.abort()
        if (!stillThis()) return
        const recording = new Blob(parts, { type: 'audio/webm' })
        if (recording.size === 0) return end({ ok: false, error: 'audio' })
        hearing.take(recording)
        end({ ok: true, text: '' })
      })
      recorder.start()
      const began = performance.now()
      const now = { level: 0, heard: '' }
      const tell = (): void => {
        // After Stop the box says it transcribes, until the recording has ended.
        if (recorder.state !== 'recording') return
        for (const listener of listeners) listener({ id, phase: 'listening', ...now })
      }
      tell()
      try {
        const context = (audio = new AudioContext())
        const analyser = context.createAnalyser()
        context.createMediaStreamSource(sound).connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        meter = setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          now.level = loudness(samples)
          tell()
        }, LOUDNESS_EVERY)
      } catch (error) {
        // The loudness is an extra: the recording goes on without it.
        console.warn('The loudness of the voice cannot be measured.', error)
      }
      const { soFar } = hearing
      if (soFar)
        void (async () => {
          for (;;) {
            await new Promise((done) => setTimeout(done, SO_FAR_EVERY))
            if (over.signal.aborted || recorder.state !== 'recording') return
            if (performance.now() - began >= SO_FAR_FOR) return
            // Everything recorded until now, as one file that begins like the whole one.
            await new Promise<void>((done) => {
              gathered = done
              over.signal.addEventListener('abort', () => done(), { once: true })
              recorder.requestData()
            })
            gathered = undefined
            if (over.signal.aborted) return
            const recording = new Blob(parts, { type: 'audio/webm' })
            // Nothing heard yet.
            if (recording.size === 0) continue
            const words = await soFar(recording, over.signal).catch(() => null)
            if (over.signal.aborted) return
            if (words) {
              now.heard = words
              tell()
            }
          }
        })()
      return await ended
    } catch (error) {
      return { ok: false, error: refusedBy(error) }
    } finally {
      over.abort()
      clearInterval(meter)
      void audio?.close().catch(() => undefined)
      if (stillThis()) running = undefined
      for (const track of sound?.getTracks() ?? []) track.stop()
    }
  }
  return {
    supported: true,
    start,
    async stop(id) {
      if (running?.id !== id) return
      const { recorder, over } = running
      over.abort()
      // Cancel meanwhile ends the recording without it.
      if (recorder) setTimeout(() => recorder.state === 'recording' && recorder.stop(), AFTER_STOP)
    },
    async cancel(id) {
      if (running?.id !== id) return
      const { end, over } = running
      running = undefined
      over.abort()
      end({ ok: false, error: 'cancelled' })
    },
    openSettings,
    onState(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
