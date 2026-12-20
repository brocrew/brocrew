export class SpeechError extends Error {}

/** The key permissions this plugin uses, by the names ElevenLabs gives them. */
export const PERMISSIONS = ['text_to_speech', 'voices_read', 'user_read'] as const
export class MissingPermission extends SpeechError {
  constructor(readonly permission?: string) {
    super(
      permission
        ? `ElevenLabs refused this key: it is missing the ${permission} permission.`
        : 'ElevenLabs refused this key: a permission is missing.',
    )
  }
}
/** ElevenLabs answers a key without a needed permission with status "missing_permissions". */
function missingPermission(status: number, text: string) {
  if (status !== 401 && status !== 403) return
  try {
    const { detail } = JSON.parse(text) as { detail?: { status?: unknown; message?: unknown } }
    if (detail?.status !== 'missing_permissions') return
    const named = /permission\s+([a-z_]+)/.exec(String(detail.message ?? ''))?.[1]
    return { permission: PERMISSIONS.find((one) => one === named) }
  } catch {
    return
  }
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
    // A body that cannot be read says nothing about permissions.
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(chunks).subarray(0, limit).toString('utf8')
}

export function elevenLabs(base = 'https://api.elevenlabs.io', request = fetch) {
  async function call(
    route: string,
    key: string,
    signal: AbortSignal,
    body?: { text: string; voice_settings?: { speed: number } },
  ): Promise<Response> {
    try {
      const response = await request(new URL(route, base), {
        method: body ? 'POST' : 'GET',
        headers: {
          'xi-api-key': key,
          ...(body && { 'content-type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
      })
      if (response.ok) return response
      // Only a refusal can say a permission is missing; read a little of it, never a long body.
      const refusal = response.status === 401 || response.status === 403
      const missing = refusal ? missingPermission(response.status, await head(response)) : undefined
      if (!refusal) await response.body?.cancel()
      if (missing) throw new MissingPermission(missing.permission)
      if (response.status === 401 || (!body && response.status === 403))
        throw new SpeechError('ElevenLabs refused this key.')
      if (body && response.status === 404)
        throw new SpeechError(
          'This voice is unavailable. Call list_voices, then choose_voice with a free voice.',
        )
      throw new SpeechError('ElevenLabs could not complete the request.')
    } catch (error) {
      if (error instanceof SpeechError) throw error
      throw new SpeechError('Could not reach ElevenLabs. Try again.')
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
    async make(key: string, voiceId: string, text: string, signal: AbortSignal, speed?: number) {
      const response = await call(
        '/v1/text-to-speech/' + encodeURIComponent(voiceId) + '?output_format=mp3_44100_128',
        key,
        signal,
        { text, ...(speed !== undefined && { voice_settings: { speed } }) },
      )
      try {
        return Buffer.from(await response.arrayBuffer())
      } catch {
        throw new SpeechError('Could not read the speech from ElevenLabs. Try again.')
      }
    },
  }
}
