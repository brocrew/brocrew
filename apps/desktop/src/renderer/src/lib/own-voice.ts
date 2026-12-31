import type { SpokenResult } from '../../../shared/speaking'

const COULD_NOT = 'Your computer’s voice couldn’t read this. Check its sound settings.'

/** Whether this window has the computer's own voice. */
export const hasOwnVoice = (): boolean => typeof speechSynthesis !== 'undefined'

/** Chromium drops the events of a part nobody holds. */
const held = new Set<SpeechSynthesisUtterance>()

function readPart(words: string, begun: () => void): Promise<'ended' | 'stopped' | 'failed'> {
  return new Promise((resolve) => {
    const part = new SpeechSynthesisUtterance(words)
    held.add(part)
    part.onstart = begun
    const over = (how: 'ended' | 'stopped' | 'failed'): void => {
      held.delete(part)
      resolve(how)
    }
    part.onend = () => over('ended')
    part.onerror = ({ error }) =>
      over(error === 'interrupted' || error === 'canceled' ? 'stopped' : 'failed')
    speechSynthesis.speak(part)
  })
}

/**
 * Reads the paragraphs with the computer's own voice; `begun` once it sounds. All windows share that
 * voice, and stopping it stops it for all: so the newest text ends another window's, quietly, and
 * hands over one paragraph at a time.
 */
export async function readWithOwnVoice(
  paragraphs: readonly string[],
  signal: AbortSignal,
  begun: () => void,
): Promise<SpokenResult | 'stopped'> {
  if (!hasOwnVoice()) return { ok: false, error: COULD_NOT }
  let stop = (): void => {}
  const stopped = new Promise<'stopped'>((resolve) => {
    stop = () => {
      speechSynthesis.cancel()
      resolve('stopped')
    }
  })
  signal.addEventListener('abort', stop)
  // A closed or reloaded window must not go on speaking.
  addEventListener('pagehide', stop)
  try {
    speechSynthesis.cancel()
    for (const words of paragraphs) {
      const came = await Promise.race([readPart(words, begun), stopped])
      if (came === 'failed') return { ok: false, error: COULD_NOT }
      if (came === 'stopped') return came
    }
    return { ok: true }
  } finally {
    signal.removeEventListener('abort', stop)
    removeEventListener('pagehide', stop)
  }
}
