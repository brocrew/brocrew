import type { SpokenResult } from '../../../shared/speaking'

/** The computer's voice is for its own language, and stays silent on letters it does not know. */
const LANGUAGE_OF: readonly (readonly [RegExp, string])[] = [
  [/\p{Script=Arabic}/gu, 'ar'],
  [/\p{Script=Hebrew}/gu, 'he'],
  [/\p{Script=Cyrillic}/gu, 'ru'],
  [/\p{Script=Greek}/gu, 'el'],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, 'ja'],
  [/\p{Script=Hangul}/gu, 'ko'],
  [/\p{Script=Han}/gu, 'zh'],
  [/\p{Script=Devanagari}/gu, 'hi'],
  [/\p{Script=Thai}/gu, 'th'],
]
function languageOf(words: string): string | undefined {
  const letters = words.match(/\p{L}/gu)?.length ?? 0
  return LANGUAGE_OF.find(([of]) => (words.match(of)?.length ?? 0) * 2 > letters)?.[1]
}
/** Whether the voice of the computer's own language would leave something of this out, silently. */
export const needsAnotherLanguage = (paragraphs: readonly string[]): boolean =>
  paragraphs.some((words) => languageOf(words) !== undefined)

const COULD_NOT = 'Your computer’s voice couldn’t read this. Check its sound settings.'

/** Whether this window has the computer's own voice. */
export const hasOwnVoice = (): boolean => typeof speechSynthesis !== 'undefined'

/** Chromium drops the events of a part nobody holds. */
const held = new Set<SpeechSynthesisUtterance>()

function readPart(words: string, begun: () => void): Promise<'ended' | 'stopped' | 'failed'> {
  return new Promise((resolve) => {
    const part = new SpeechSynthesisUtterance(words)
    held.add(part)
    const language = languageOf(words)
    if (language) part.lang = language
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
): Promise<SpokenResult> {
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
      if (came === 'stopped') break
    }
    return { ok: true }
  } finally {
    signal.removeEventListener('abort', stop)
    removeEventListener('pagehide', stop)
  }
}
