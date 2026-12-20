export class SpeechError extends Error {}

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
      await response.body?.cancel()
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
