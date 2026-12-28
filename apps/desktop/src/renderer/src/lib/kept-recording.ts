import { shallowReactive } from 'vue'
import type { DictationClient, DictationPlugin } from '../../../shared/dictation'
import { VOICE_ERRORS } from '../../../shared/voice'

/** What was said into one draft and is not its text yet. */
export interface KeptRecording {
  /** On its way to the plugin. */
  readonly sending: boolean
  /** Why it is not text, in words for the person, or null. */
  readonly failure: string | null
  /** Has the plugin turn a recording into text, which then joins this draft. */
  take(recording: Blob, plugin: DictationPlugin, client: DictationClient): void
  again(): void
  /** Forgets the recording, also one that is on its way. */
  discard(): void
}

interface Held {
  readonly recording: Blob
  readonly plugin: DictationPlugin
  readonly client: DictationClient
  /** The try on its way, or null after one that failed. */
  readonly trying: string | null
  readonly failure: string | null
}

/**
 * The words in the beginning of a recording still going on, or null: never its text, and silent
 * when it fails. `signal` cancels it.
 */
export async function wordsSoFar(
  recording: Blob,
  plugin: DictationPlugin,
  client: DictationClient,
  signal: AbortSignal,
): Promise<string | null> {
  const sound = await recording.arrayBuffer()
  if (signal.aborted) return null
  const id = crypto.randomUUID()
  const cancel = (): void => void client.cancel(id).catch(() => undefined)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await client.transcribe(id, plugin.id, sound, true)
    return result.ok && !signal.aborted ? result.text.trim() || null : null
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

  async function send(key: string, { recording, plugin, client }: Held): Promise<void> {
    const trying = crypto.randomUUID()
    held.set(key, { recording, plugin, client, trying, failure: null })
    let failure: string | null = null
    try {
      const sound = await recording.arrayBuffer()
      // Cancelled before main knew of it, so main could not cancel it.
      if (held.get(key)?.trying !== trying) return
      const result = await client.transcribe(trying, plugin.id, sound)
      if (held.get(key)?.trying !== trying) return
      if (result.ok && result.text) {
        held.delete(key)
        say(key, result.text)
        return
      }
      failure = result.ok ? VOICE_ERRORS.empty : result.error
    } catch (error) {
      console.warn('A recording was not turned into text.', error)
    }
    if (held.get(key)?.trying !== trying) return
    failure ??= `Couldn't reach ${plugin.name}. Try again.`
    held.set(key, { recording, plugin, client, trying: null, failure })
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
      take: (recording, plugin, client) =>
        void send(key, { recording, plugin, client, trying: null, failure: null }),
      again: () => {
        const one = held.get(key)
        if (one && one.trying === null) void send(key, one)
      },
      discard: () => discard(key),
    }),
    keys: () => [...held.keys()],
    keepOnly: (keep: ReadonlySet<string>) => {
      for (const key of [...held.keys()]) if (!keep.has(key)) discard(key)
    },
  }
}
