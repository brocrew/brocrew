import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { extname } from 'node:path'
import { pipeline } from 'node:stream/promises'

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
/** No sound came out of this computer, whatever ElevenLabs did. */
export class NotPlayed extends SpeechError {}
/** ElevenLabs no longer has the voice it was asked to speak with. */
export class VoiceGone extends SpeechError {
  constructor() {
    super('This voice is unavailable. Call list_voices, then choose_voice with a free voice.')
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
  if (speaking && status === 404) return new VoiceGone()
  // Only ElevenLabs' own short name for the reason, never its text.
  const code = [detail.code, detail.status].find(
    (one): one is string => typeof one === 'string' && /^[a-z_]{1,60}$/.test(one),
  )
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
 * How long one recording may take to become text. An agent may send hours of sound, and giving up
 * on one that would have finished loses what was paid for it. The app waits longer than this.
 */
const TRANSCRIBE_MS = 60 * 60_000

/** By the endings ElevenLabs lists; it looks at the sound itself, so another ending still goes. */
const TYPES: Record<string, string> = {
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.aiff': 'audio/aiff',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
}

/** Where the samples lie in a WAV file of 16 kHz, 16 bit, one channel; undefined for any other. */
async function rawSoundIn(path: string) {
  const file = await open(path)
  try {
    const { size } = await file.stat()
    const at = async (offset: number, length: number) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, offset)
      return buffer.subarray(0, bytesRead)
    }
    const top = await at(0, 12)
    if (top.toString('latin1', 0, 4) !== 'RIFF' || top.toString('latin1', 8) !== 'WAVE') return
    let plain = false
    // Chunk by chunk: whatever a file carries before its sound is stepped over.
    for (let offset = 12; offset + 8 <= size;) {
      const head = await at(offset, 8)
      const name = head.toString('latin1', 0, 4)
      const length = head.readUInt32LE(4)
      const start = offset + 8
      if (name === 'fmt ' && length >= 16 && start + 16 <= size) {
        const format = await at(start, 16)
        plain =
          format.readUInt16LE(0) === 1 &&
          format.readUInt16LE(2) === 1 &&
          format.readUInt32LE(4) === 16_000 &&
          format.readUInt16LE(14) === 16
      }
      if (name === 'data')
        return plain ? { start, length: Math.min(length, size - start) } : undefined
      offset = start + length + (length % 2)
    }
  } finally {
    await file.close()
  }
}

/**
 * Posts a file as a form, read from disk as it goes so that a long video never sits in memory.
 * Not `fetch`: it gives up after 300 s without an answer, and a failure while it streams a form
 * throws an error nothing can catch, which would stop the plugin.
 */
async function postRecording(
  url: URL,
  key: string,
  recording: { path: string; bytes: number },
  signal: AbortSignal,
  /** The samples to send as raw sound, instead of the file as it is. */
  samples?: { start: number; length: number },
) {
  const boundary = randomUUID()
  const field = (name: string, value: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
  const ending = samples ? '.pcm' : extname(recording.path).toLowerCase()
  const before = Buffer.from(
    field('model_id', 'scribe_v2') +
      // No "(laughter)" or "(background noise)" in somebody's message.
      field('tag_audio_events', 'false') +
      (samples ? field('file_format', 'pcm_s16le_16') : '') +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; ` +
      `filename="recording${TYPES[ending] || samples ? ending : ''}"\r\n` +
      `Content-Type: ${TYPES[ending] ?? 'application/octet-stream'}\r\n\r\n`,
  )
  const after = Buffer.from(`\r\n--${boundary}--\r\n`)
  const request = (url.protocol === 'https:' ? https : http).request(url, {
    method: 'POST',
    headers: {
      'xi-api-key': key,
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': before.length + (samples?.length ?? recording.bytes) + after.length,
    },
    signal,
  })
  const answered = once(request, 'response') as Promise<[http.IncomingMessage]>
  // A refusal can come before the whole file is sent; the answer says it, not the sending.
  const sending = pipeline(async function* () {
    yield before
    if (!samples) yield* createReadStream(recording.path)
    else if (samples.length)
      yield* createReadStream(recording.path, {
        start: samples.start,
        end: samples.start + samples.length - 1,
      })
    yield after
  }, request).catch(() => undefined)
  const [response] = await answered
  const ok = response.statusCode! >= 200 && response.statusCode! < 300
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    chunks.push(chunk)
    size += chunk.length
    // A refusal gives its reason at the start; a long one is never read.
    if (!ok && size >= 2000) break
  }
  if (!ok) request.destroy()
  await sending
  return { ok, status: response.statusCode!, body: Buffer.concat(chunks).toString('utf8') }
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
    /** The words in a recording, in whatever language they were spoken. */
    async transcribe(key: string, recording: { path: string; bytes: number }, signal: AbortSignal) {
      // A WAV of 16 kHz, 16 bit, one channel goes on without its header, named as raw sound: so
      // comes a piece of a recording that is still being made.
      const wav = extname(recording.path).toLowerCase() === '.wav'
      const samples = wav ? await rawSoundIn(recording.path) : undefined
      // Less than a tenth of a second is refused, and has no words: no error, which would end the
      // tries for the words so far.
      if (samples && samples.length < 3200) return ''
      const deadline = AbortSignal.timeout(transcribeMs)
      try {
        const answer = await postRecording(
          new URL('/v1/speech-to-text', base),
          key,
          recording,
          AbortSignal.any([signal, deadline]),
          samples,
        )
        if (!answer.ok) throw refusedBy(answer.status, answer.body.slice(0, 2000), false)
        try {
          const { text } = JSON.parse(answer.body) as { text?: unknown }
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
