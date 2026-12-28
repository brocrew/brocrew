export class SpeechError extends Error {
  /** `next`: what an agent hears besides the message, namely who can change it. */
  constructor(
    message: string,
    readonly next?: string,
  ) {
    super(message)
  }
}
export class RefusedKey extends SpeechError {
  constructor() {
    super(
      'ElevenLabs refused this key.',
      'The person can save another key in Settings → Plugins → ElevenLabs.',
    )
  }
}

/** The key permissions this plugin uses, by the names ElevenLabs gives them. */
export const PERMISSIONS = ['text_to_speech', 'voices_read', 'user_read', 'speech_to_text'] as const
export class MissingPermission extends SpeechError {
  constructor(readonly permission?: string) {
    super(
      permission
        ? `ElevenLabs refused this key: it is missing the ${permission} permission.`
        : 'ElevenLabs refused this key: a permission is missing.',
    )
  }
}
export class MissingKey extends SpeechError {
  constructor() {
    super(
      'The ElevenLabs key is missing. The person can add it in Settings → Plugins → ElevenLabs.',
    )
  }
}
export class OutOfCredits extends SpeechError {
  constructor() {
    super(
      'The ElevenLabs credits are used up.',
      'The person can add credits in their ElevenLabs account.',
    )
  }
}
export class Unreachable extends SpeechError {
  constructor() {
    super('Could not reach ElevenLabs. Try again.')
  }
}
export class TooSlow extends SpeechError {
  constructor() {
    super('ElevenLabs took too long to answer.')
  }
}
/** What a refusal by ElevenLabs means. Its names: elevenlabs.io/docs/eleven-api/resources/errors, and `status` before those. */
function refusedBy(status: number, text: string, speaking: boolean): SpeechError {
  let detail: { code?: unknown; status?: unknown; message?: unknown } = {}
  try {
    detail = (JSON.parse(text) as { detail?: typeof detail }).detail ?? {}
  } catch {
    // Not JSON: the status says enough.
  }
  const says = (...names: string[]) =>
    names.some((one) => [detail.code, detail.status].includes(one))
  const keyRefused = status === 401 || status === 403
  if (keyRefused && says('missing_permissions', 'insufficient_permissions')) {
    const named = /permission\s+([a-z_]+)/.exec(String(detail.message ?? ''))?.[1]
    return new MissingPermission(PERMISSIONS.find((one) => one === named))
  }
  if (says('insufficient_credits', 'quota_exceeded')) return new OutOfCredits()
  if (status === 401 || (!speaking && status === 403)) return new RefusedKey()
  if (speaking && status === 404)
    return new SpeechError(
      'This voice is unavailable. Call list_voices, then choose_voice with a free voice.',
    )
  // Only ElevenLabs' own short name for the reason, never its text.
  const code = /^[a-z_]{1,60}$/.exec(String(detail.code ?? ''))?.[0]
  return new SpeechError(`ElevenLabs could not complete the request${code ? ` (${code})` : ''}.`)
}

interface Voice {
  id: string
  name: string
  /** ElevenLabs' own labels for the voice (for example gender, accent, age) and its description. */
  labels: Record<string, string>
  description?: string
}
interface VoicePage {
  voices: Array<{
    voice_id: string
    name?: string | null
    labels?: Record<string, unknown> | null
    description?: string | null
  }>
  has_more: boolean
  next_page_token?: string | null
}

/** The first couple of thousand bytes of an answer; the rest is dropped unread. */
async function head(response: Response, limit = 2000) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < limit) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
    }
  } catch {
    // A body that cannot be read gives no reason.
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(chunks).subarray(0, limit).toString('utf8')
}

/**
 * How long one recording may take to become text; the app waits longer. It stays under the 300 s
 * after which Node's fetch gives up by itself, which would read as "couldn't reach".
 */
const TRANSCRIBE_MS = 290_000

/** The samples of a WAV file that holds 16 kHz, 16 bit, one channel; undefined for any other. */
export function rawSound(file: Buffer): Buffer | undefined {
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') return
  let plain = false
  for (let at = 12; at + 8 <= file.length;) {
    const name = file.toString('latin1', at, at + 4)
    const size = file.readUInt32LE(at + 4)
    const start = at + 8
    if (name === 'fmt ' && size >= 16 && start + 16 <= file.length)
      plain =
        file.readUInt16LE(start) === 1 &&
        file.readUInt16LE(start + 2) === 1 &&
        file.readUInt32LE(start + 4) === 16_000 &&
        file.readUInt16LE(start + 14) === 16
    if (name === 'data') return plain ? file.subarray(start, start + size) : undefined
    at = start + size + (size % 2)
  }
}

export function elevenLabs(
  base = 'https://api.elevenlabs.io',
  request = fetch,
  transcribeMs = TRANSCRIBE_MS,
) {
  async function call(
    route: string,
    key: string,
    signal: AbortSignal,
    body?: { type: string; data: string | ArrayBuffer },
    deadline = AbortSignal.timeout(45_000),
  ): Promise<Response> {
    try {
      const response = await request(new URL(route, base), {
        method: body ? 'POST' : 'GET',
        headers: {
          'xi-api-key': key,
          ...(body && { 'content-type': body.type }),
        },
        body: body?.data,
        redirect: 'error',
        signal: AbortSignal.any([signal, deadline]),
      })
      if (response.ok) return response
      // A refusal gives its reason at the start; a long body is never read.
      const speaking = route.startsWith('/v1/text-to-speech/')
      throw refusedBy(response.status, await head(response), speaking)
    } catch (error) {
      if (error instanceof SpeechError) throw error
      throw new Unreachable()
    }
  }

  return {
    async check(key: string, signal: AbortSignal) {
      const response = await call('/v2/voices?page_size=1&include_total_count=false', key, signal)
      await response.body?.cancel()
    },
    /** The account's plan and how many characters it has used, from its subscription. */
    async subscription(key: string, signal: AbortSignal) {
      const response = await call('/v1/user/subscription', key, signal)
      try {
        const { tier, character_count, character_limit } = await response.json()
        if (
          typeof tier !== 'string' ||
          !Number.isFinite(character_count) ||
          !Number.isFinite(character_limit)
        )
          throw new Error()
        return { plan: tier, used: character_count as number, limit: character_limit as number }
      } catch {
        throw new SpeechError('Could not read the account balance from ElevenLabs.')
      }
    },
    async voices(key: string, signal: AbortSignal, search?: string): Promise<Voice[]> {
      const query = new URLSearchParams({ page_size: '100', include_total_count: 'false' })
      if (search) query.set('search', search)
      const seen = new Set<string>()
      const voices: Voice[] = []
      try {
        for (;;) {
          const response = await call('/v2/voices?' + query, key, signal)
          const page: VoicePage = await response.json()
          for (const voice of page.voices)
            voices.push({
              id: voice.voice_id,
              name: voice.name?.trim() || '(unnamed voice)',
              labels: Object.fromEntries(
                Object.entries(voice.labels ?? {}).filter(
                  (entry): entry is [string, string] =>
                    typeof entry[1] === 'string' && entry[1] !== '',
                ),
              ),
              ...(voice.description?.trim() && { description: voice.description.trim() }),
            })
          if (!page.has_more) return voices
          const next = page.next_page_token
          if (!next || seen.has(next)) throw new Error()
          seen.add(next)
          query.set('next_page_token', next)
        }
      } catch (error) {
        if (error instanceof SpeechError) throw error
        throw new SpeechError('ElevenLabs could not list the voices.')
      }
    },
    /** The words in a WebM recording, in whatever language they were spoken. */
    async transcribe(key: string, recording: Blob, signal: AbortSignal) {
      const form = new FormData()
      form.set('model_id', 'scribe_v2')
      // No "(laughter)" or "(background noise)" in somebody's message.
      form.set('tag_audio_events', 'false')
      // A piece of a recording that is still being made comes as WAV. ElevenLabs gets its sound
      // without the header, and is told what it is.
      const raw =
        recording.type === 'audio/wav'
          ? rawSound(Buffer.from(await recording.arrayBuffer()))
          : undefined
      // Less than a tenth of a second is refused, and has no words.
      if (raw && raw.length < 3200) return ''
      if (raw) form.set('file_format', 'pcm_s16le_16')
      form.set(
        'file',
        raw ? new Blob([new Uint8Array(raw)]) : recording,
        raw ? 'recording.pcm' : recording.type === 'audio/wav' ? 'recording.wav' : 'recording.webm',
      )
      // Sent as one block: a fetch that fails while it streams a form throws an error nothing
      // can catch (ReadableStream is already closed), which would stop the plugin.
      const encoded = new Response(form)
      const body = {
        type: encoded.headers.get('content-type')!,
        data: await encoded.arrayBuffer(),
      }
      const deadline = AbortSignal.timeout(transcribeMs)
      try {
        const response = await call('/v1/speech-to-text', key, signal, body, deadline)
        const answer = await response.text()
        try {
          const { text } = JSON.parse(answer) as { text?: unknown }
          if (typeof text === 'string') return text.trim()
        } catch {
          // Not the answer asked for, as with one that has no text.
        }
        throw new SpeechError('ElevenLabs answered without a text.')
      } catch (error) {
        if (deadline.aborted) throw new TooSlow()
        if (error instanceof SpeechError) throw error
        throw new Unreachable()
      }
    },
    async make(key: string, voiceId: string, text: string, signal: AbortSignal, speed?: number) {
      const response = await call(
        '/v1/text-to-speech/' + encodeURIComponent(voiceId) + '?output_format=mp3_44100_128',
        key,
        signal,
        {
          type: 'application/json',
          data: JSON.stringify({
            text,
            ...(speed !== undefined && { voice_settings: { speed } }),
          }),
        },
      )
      try {
        return Buffer.from(await response.arrayBuffer())
      } catch {
        throw new SpeechError('Could not read the speech from ElevenLabs. Try again.')
      }
    },
  }
}
