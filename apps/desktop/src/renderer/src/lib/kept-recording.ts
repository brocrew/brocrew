import { shallowReactive } from 'vue'
import type { DictationClient } from '../../../shared/dictation'
import type { SpeechPlugin } from '../../../shared/speech-choice'
import { VOICE_ERRORS } from '../../../shared/voice'

type Heard = (words: string) => void

/** What was said into one draft and is not its text yet. */
export interface KeptRecording {
  /** On its way to become text. */
  readonly sending: boolean
  /** Why it is not text, in words for the person, or null. */
  readonly failure: string | null
  /** Who has it, or had it last: null for this computer's own way, and without a recording. */
  readonly by: SpeechPlugin | null
  /** Has the plugin turn a recording into text, which then joins this draft: `heard` is told. */
  take(recording: Blob, plugin: SpeechPlugin, client: DictationClient, heard: Heard): void
  /**
   * The person had it tried again, by whoever is chosen now: a plugin, or null for this computer's
   * own way, which cannot read what the recorder writes and takes it `asSoundFile`. The one it was
   * made for may be gone.
   */
  again(
    by: SpeechPlugin | null,
    asSoundFile: (recording: Blob) => Promise<ArrayBuffer>,
    heard: Heard,
  ): void
  /** Forgets the recording, also one that is on its way. */
  discard(): void
}

interface Held {
  readonly recording: Blob
  /** Null for this computer's own way. */
  readonly by: SpeechPlugin | null
  readonly client: DictationClient
  /** The try on its way, or null after one that failed. */
  readonly trying: string | null
  readonly failure: string | null
}

/**
 * The words in a piece of a recording going on, '' for none: never its text. Null when it gave its
 * place to a whole recording or was cancelled; it throws when the plugin could not hear it.
 * `signal` cancels it.
 */
export async function wordsSoFar(
  sound: ArrayBuffer,
  plugin: SpeechPlugin,
  client: DictationClient,
  signal: AbortSignal,
): Promise<string | null> {
  if (signal.aborted) return null
  const id = crypto.randomUUID()
  const cancel = (): void => void client.cancel(id).catch(() => undefined)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await client.transcribe(id, plugin.id, sound, true)
    if (!result.ok && result.error !== null) throw new Error(result.error)
    return result.ok && !signal.aborted ? result.text.trim() : null
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * The recordings of a window by draft. Like the draft, one outlives its message box: the person can
 * go to Settings to repair what went wrong, and the text finds the draft it was spoken into
 * wherever they are by then. It ends with its text, with Discard, with its draft or with the app.
 */
export function createKeptRecordings(say: (key: string, text: string) => void) {
  const held = shallowReactive(new Map<string, Held>())

  async function send(
    key: string,
    { recording, by, client }: Held,
    heard: Heard,
    fileOf = (whole: Blob): Promise<ArrayBuffer> => whole.arrayBuffer(),
  ): Promise<void> {
    const trying = crypto.randomUUID()
    held.set(key, { recording, by, client, trying, failure: null })
    let failure: string | null = null
    try {
      const sound = await fileOf(recording)
      // Cancelled before main knew of it, so main could not cancel it.
      if (held.get(key)?.trying !== trying) return
      const result = await client.transcribe(trying, by?.id ?? null, sound)
      if (held.get(key)?.trying !== trying) return
      if (result.ok && result.text) {
        held.delete(key)
        say(key, result.text)
        heard(result.text.trim())
        return
      }
      failure = result.ok ? VOICE_ERRORS.empty : result.error
    } catch (error) {
      console.warn('A recording was not turned into text.', error)
    }
    if (held.get(key)?.trying !== trying) return
    failure ??= by ? `Couldn't reach ${by.name}. Try again.` : VOICE_ERRORS.recognition
    held.set(key, { recording, by, client, trying: null, failure })
  }
  function discard(key: string): void {
    const one = held.get(key)
    held.delete(key)
    if (one?.trying) void one.client.cancel(one.trying).catch(() => undefined)
  }
  return {
    of: (key: string): KeptRecording => ({
      get sending() {
        return (held.get(key)?.trying ?? null) !== null
      },
      get failure() {
        return held.get(key)?.failure ?? null
      },
      get by() {
        return held.get(key)?.by ?? null
      },
      take: (recording, plugin, client, heard) =>
        void send(key, { recording, by: plugin, client, trying: null, failure: null }, heard),
      again: (by, asSoundFile, heard) => {
        const one = held.get(key)
        if (one && one.trying === null)
          void send(key, { ...one, by }, heard, by ? undefined : asSoundFile)
      },
      discard: () => discard(key),
    }),
    keys: () => [...held.keys()],
    move: (from: string, to: string) => {
      const one = held.get(from)
      if (!one || held.has(to)) return
      held.delete(from)
      held.set(to, one)
    },
    keepOnly: (keep: ReadonlySet<string>) => {
      for (const key of [...held.keys()]) if (!keep.has(key)) discard(key)
    },
  }
}
