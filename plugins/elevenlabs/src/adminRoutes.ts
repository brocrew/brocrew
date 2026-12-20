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
  // The account's voices for the page's list. One load per saved key runs in the background, so a
  // slow list never holds up the settings read; a replaced key drops whatever the old one loads.
  let epoch = 0
  let voices: Array<{ id: string; name: string; detail: string }> | undefined
  let voicesFailed = false
  let loading = false
  const newKey = () => {
    epoch++
    voices = undefined
    voicesFailed = false
    loading = false
  }
  const loadVoices = () => {
    if (!store.key() || voices || voicesFailed || loading) return
    const mine = epoch
    loading = true
    speech
      .list(undefined, AbortSignal.timeout(45_000))
      .then(
        (list) => {
          if (mine === epoch)
            voices = list.map(({ id, name, labels }) => ({
              id,
              name,
              detail: Object.values(labels).join(' · '),
            }))
        },
        () => {
          if (mine === epoch) voicesFailed = true
        },
      )
      .finally(() => {
        if (mine === epoch) loading = false
      })
  }
  // What one settings read can carry, in bytes: the host passes a page's answer in one 16 KiB frame.
  const READ_BUDGET = 12_000
  type VoicesState = 'none' | 'failed' | 'loading' | 'ready' | 'more'
  const voicesView = (): {
    voices: Array<{ id: string; name: string; detail: string }>
    voicesState: VoicesState
  } => {
    if (!store.key()) return { voices: [], voicesState: 'none' }
    if (voicesFailed) return { voices: [], voicesState: 'failed' }
    if (!voices) return { voices: [], voicesState: 'loading' }
    return {
      voices: voices.map(({ id, name, detail }) => ({
        id,
        name: name.slice(0, 40),
        detail: detail.slice(0, 40),
      })),
      voicesState: 'ready',
    }
  }
  app.get('/healthz', (_req, res) => res.json({ ok: true, version }))
  app.get('/v1/configuration', (_req, res) => {
    try {
      loadVoices()
      const body = {
        keySaved: Boolean(store.key()),
        keyResult,
        intro: store.intro(),
        assignments: store.assignments().map((one) => ({
          ...one,
          voiceName: voices?.find(({ id }) => id === one.voiceId)?.name.slice(0, 40),
        })),
        ...voicesView(),
        previewResult,
      }
      // Leave out the last voices until the whole answer fits, and say so.
      while (Buffer.byteLength(JSON.stringify(body)) > READ_BUDGET) {
        if (body.voices.length > 0) {
          body.voices.pop()
          body.voicesState = 'more'
        } else if (body.assignments.some((one) => one.voiceName !== undefined)) {
          body.assignments = body.assignments.map((one) => ({ ...one, voiceName: undefined }))
        } else break
      }
      res.json(body)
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
          newKey()
          previewResult = ''
          // A saved key is checked at once, so a wrong one is told so here and now.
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
        case 'remove-key':
          store.removeKey()
          newKey()
          keyResult = null
          previewResult = ''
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
