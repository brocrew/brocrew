import type { VoiceBridge, VoiceError, VoiceResult, VoiceState } from '../../../shared/voice'

const SOUND = 'audio/webm;codecs=opus'
/** How long the recorder goes on after Stop: the last word often ends after the press. */
const AFTER_STOP = 200

interface Dictating {
  readonly id: string
  readonly end: (result: VoiceResult) => void
  recorder?: MediaRecorder
}

function refusedBy(error: unknown): VoiceError {
  const name = error instanceof DOMException ? error.name : ''
  return name === 'NotAllowedError' ? 'microphone' : 'audio'
}

/**
 * The window's own recorder, as a way to dictate: from the press on the microphone until Stop. The
 * recording goes where `begin` says as it starts, which sees to its text, so the result here has
 * none.
 */
export function voiceRecorder(
  begin: () => (recording: Blob) => void,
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
    const one: Dictating = { id, end }
    running = one
    const stillThis = (): boolean => running === one
    const take = begin()
    let sound: MediaStream | undefined
    try {
      // Cancel can come while the person still answers the question for the microphone.
      if (!(await allowed())) return { ok: false, error: 'microphone' }
      if (!stillThis()) return await ended
      sound = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!stillThis()) return await ended
      const parts: Blob[] = []
      const recorder = new MediaRecorder(sound, { mimeType: SOUND })
      one.recorder = recorder
      recorder.addEventListener('dataavailable', ({ data }) => parts.push(data))
      // Also after an error or when the microphone is unplugged: what was said until then counts.
      recorder.addEventListener('stop', () => {
        if (!stillThis()) return
        const recording = new Blob(parts, { type: 'audio/webm' })
        if (recording.size === 0) return end({ ok: false, error: 'audio' })
        take(recording)
        end({ ok: true, text: '' })
      })
      recorder.start()
      for (const listener of listeners) listener({ id, phase: 'listening' })
      return await ended
    } catch (error) {
      return { ok: false, error: refusedBy(error) }
    } finally {
      if (stillThis()) running = undefined
      for (const track of sound?.getTracks() ?? []) track.stop()
    }
  }
  return {
    supported: true,
    start,
    async stop(id) {
      const recorder = running?.id === id ? running.recorder : undefined
      // Cancel meanwhile ends the recording without it.
      if (recorder) setTimeout(() => recorder.state === 'recording' && recorder.stop(), AFTER_STOP)
    },
    async cancel(id) {
      if (running?.id !== id) return
      const { end } = running
      running = undefined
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
