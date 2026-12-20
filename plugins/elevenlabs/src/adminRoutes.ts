import type { Express } from 'express'
import type { Logger } from '../../shared/logger.js'
import { SpeechError } from './elevenlabs.js'
import type { speechService } from './speech.js'
import type { voiceStore } from './state.js'

const nonBlank = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

export function registerAdminRoutes(
  app: Express,
  store: ReturnType<typeof voiceStore>,
  speech: ReturnType<typeof speechService>,
  logger: Logger,
  version: string,
) {
  let keyResult: 'works' | 'refused' | 'unavailable' | null = null
  let previewResult = ''
  // The account's voices for the page's list, fetched once per saved key.
  let voices: Array<{ id: string; name: string }> | undefined
  app.get('/healthz', (_req, res) => res.json({ ok: true, version }))
  app.get('/v1/configuration', async (req, res) => {
    const request = new AbortController()
    res.once('close', () => request.abort())
    try {
      const keySaved = Boolean(store.key())
      if (keySaved && !voices) {
        try {
          voices = (await speech.list(undefined, request.signal)).map(({ id, name }) => ({
            id,
            name,
          }))
        } catch {
          // The page says the list could not be loaded and asks again on its next read.
        }
      }
      res.json({
        keySaved,
        keyResult,
        intro: store.intro(),
        assignments: store.assignments(),
        voices: keySaved ? (voices ?? null) : [],
        previewResult,
      })
    } catch {
      res.status(500).json({ error: 'unavailable' })
    }
  })
  app.post('/v1/configuration', async (req, res) => {
    const { configRevision, payload } = req.body ?? {}
    if (!Number.isSafeInteger(configRevision) || configRevision < 0 || !payload)
      return res.status(400).json({ error: 'invalid' })
    const { action, key, slug, enabled, template, voiceId, text } = payload
    const request = new AbortController()
    res.once('close', () => request.abort())
    try {
      switch (action) {
        case 'save-key':
          if (typeof key !== 'string' || !/^[!-~]+$/.test(key)) break
          store.setKey(key)
          voices = undefined
          keyResult = null
          previewResult = ''
          return res.json({ applied: true })
        case 'remove-key':
          store.removeKey()
          voices = undefined
          keyResult = null
          previewResult = ''
          return res.json({ applied: true })
        case 'check-key':
          if (!store.key()) break
          try {
            await speech.check(request.signal)
            keyResult = 'works'
          } catch (error) {
            keyResult =
              error instanceof SpeechError && error.message === 'ElevenLabs refused this key.'
                ? 'refused'
                : 'unavailable'
          }
          return res.json({ applied: true })
        case 'save-intro':
          if (
            typeof enabled !== 'boolean' ||
            typeof template !== 'string' ||
            (enabled && !nonBlank(template))
          )
            break
          store.setIntro({ enabled, template })
          return res.json({ applied: true })
        case 'remove-voice':
          if (!nonBlank(slug)) break
          store.remove(slug)
          return res.json({ applied: true })
        case 'try-voice':
          if (!nonBlank(voiceId) || !nonBlank(text)) break
          try {
            const { playback } = await speech.preview(voiceId, text, request.signal)
            previewResult = playback
          } catch (error) {
            previewResult =
              error instanceof SpeechError ? error.message : 'Could not try the voice.'
          }
          return res.json({ applied: true })
      }
      return res.status(400).json({ error: 'invalid' })
    } catch {
      logger.warn('Settings change failed.')
      return res.status(500).json({ error: 'unavailable' })
    }
  })
}
