import { onTestFinished, vi } from 'vitest'

/** Real sound from this page, in place of a microphone, until the test ends. */
export function aMadeUpVoice(): AudioContext {
  const audio = new AudioContext()
  onTestFinished(() => audio.close())
  const tone = audio.createOscillator()
  tone.start()
  // Each recording closes the microphone it was given.
  vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(async () => {
    const out = audio.createMediaStreamDestination()
    tone.connect(out)
    return out.stream
  })
  return audio
}
