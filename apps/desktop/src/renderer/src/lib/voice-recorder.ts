import type { VoiceBridge, VoiceError, VoiceResult, VoiceState } from '../../../shared/voice'
import { PIECE_RATE, soundFile, soundPieces } from './sound-pieces'

const SOUND = 'audio/webm;codecs=opus'

/** How long the recorder goes on after Stop: the last word often ends after the press. */
const AFTER_STOP = 200
/** How soon to look again while there is too little sound for a piece. */
const TOO_LITTLE = 100
/** How often the loudness is measured. */
const LOUDNESS_EVERY = 100
/**
 * When the first words so far are asked for, and the soonest each next try goes after the one
 * before; it also waits for the answer.
 */
const SO_FAR_EVERY = 1_000

/** Where one recording goes. */
export interface Hearing {
  /** The whole recording, after Stop: whoever gets it sees to its text. */
  take(recording: Blob): void
  /**
   * The words in a piece of the recording going on, as a WAV file: '' for none, null when it gave
   * way. It throws when the piece cannot be heard: before any answer came, no more go in this
   * recording. Left out, nothing goes before Stop. Cancelled by `signal`.
   */
  soFar?: (sound: ArrayBuffer, signal: AbortSignal) => Promise<string | null>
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

/** A recording of the window's own as a WAV file, for an engine that cannot read {@link SOUND}. */
export async function asSoundFile(recording: Blob): Promise<ArrayBuffer> {
  const whole = await recording.arrayBuffer()
  const sound = await new OfflineAudioContext(1, 1, PIECE_RATE).decodeAudioData(whole)
  return soundFile(sound.getChannelData(0))
}

/**
 * The window's own recorder, as a way to dictate: from the press on the microphone until Stop. The
 * recording goes where `begin` says as it starts, which sees to its text, so the result here has
 * none. While it listens it tells how loud the voice is, and the words so far where they are
 * wanted.
 */
export function voiceRecorder(
  begin: () => Hearing,
  /** Whether the person allows the microphone, once they have answered; without `ask`, a yes before. */
  allowed: (ask: boolean) => Promise<boolean>,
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
      if (!(await allowed(true))) return { ok: false, error: 'microphone' }
      if (!stillThis()) return await ended
      sound = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!stillThis()) return await ended
      const parts: Blob[] = []
      const recorder = new MediaRecorder(sound, { mimeType: SOUND })
      one.recorder = recorder
      recorder.addEventListener('dataavailable', ({ data }) => parts.push(data))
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
      const now = { level: 0, heard: '' }
      const tell = (): void => {
        // From Stop on the box says it transcribes, until the recording has ended.
        if (over.signal.aborted || recorder.state !== 'recording') return
        for (const listener of listeners) listener({ id, phase: 'listening', ...now })
      }
      tell()
      const { soFar } = hearing
      const pieces = soFar && soundPieces()
      let taker: ScriptProcessorNode | undefined
      try {
        // At the rate of the pieces where there are any: the browser converts the microphone's.
        const context = (audio = new AudioContext(pieces ? { sampleRate: PIECE_RATE } : {}))
        const source = context.createMediaStreamSource(sound)
        const analyser = context.createAnalyser()
        source.connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        meter = setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          now.level = loudness(samples)
          tell()
        }, LOUDNESS_EVERY)
        if (pieces) {
          // Its output stays silent; it plays only so that the sound passes through it.
          taker = context.createScriptProcessor(4096, 1, 1)
          taker.addEventListener('audioprocess', ({ inputBuffer }) =>
            pieces.add(inputBuffer.getChannelData(0)),
          )
          source.connect(taker)
          taker.connect(context.destination)
        }
      } catch (error) {
        // The loudness and the words so far are extras: the recording goes on without them.
        console.warn('The sound of the voice cannot be followed.', error)
      }
      if (soFar && pieces && taker) {
        // Once the tries end, nobody takes the sound any more.
        const following = taker
        void (async () => {
          let next = SO_FAR_EVERY
          let understood = false
          for (;;) {
            await new Promise((done) => setTimeout(done, next))
            if (over.signal.aborted || recorder.state !== 'recording') return
            const piece = pieces.take()
            if (!piece) {
              next = TOO_LITTLE
              continue
            }
            const sent = performance.now()
            let words: string | null = null
            try {
              words = await soFar(piece.sound, over.signal)
              understood ||= words !== null
            } catch {
              // A plugin that cannot hear the pieces hears only the whole recording; one that has
              // answered tries the next, since a busy moment passes.
              if (!understood) return
            }
            if (over.signal.aborted) return
            next = Math.max(0, SO_FAR_EVERY - (performance.now() - sent))
            // Nothing heard: the words shown stay, and a full piece leaves a gap that the text fills.
            if (!words) continue
            const heard = piece.heard(words)
            if (heard !== now.heard) {
              now.heard = heard
              tell()
            }
          }
        })().finally(() => following.disconnect())
      }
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
    isAllowed: () => allowed(false),
    async stop(id) {
      // Only once it records: before that, Cancel ends it.
      if (running?.id !== id || !running.recorder || running.over.signal.aborted) return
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
