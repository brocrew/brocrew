import { readFile, stat } from 'node:fs/promises'
import type { Express } from 'express'
import type { Logger } from '../../shared/logger.js'
import {
  MissingKey,
  MissingPermission,
  OutOfCredits,
  PERMISSIONS,
  RefusedKey,
  SpeechError,
  TooSlow,
  Unreachable,
  NotPlayed,
  VoiceGone,
} from './elevenlabs.js'
import type { speechService } from './speech.js'
import type { voiceStore } from './state.js'

const nonBlank = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

/** ElevenLabs' own page for keys, as its quickstart links it. */
export const KEYS_PAGE = 'https://elevenlabs.io/app/api/api-keys'

const MISSING_KEY = 'Add your ElevenLabs key in Settings → Plugins.'

/** What both of the person's own requests can fail on, said to the person. */
function accountFailure(error: unknown) {
  if (error instanceof MissingKey) return MISSING_KEY
  if (error instanceof RefusedKey)
    return 'ElevenLabs refused your key. Check it in Settings → Plugins.'
  if (error instanceof OutOfCredits) return 'Your ElevenLabs credits are used up.'
  if (error instanceof Unreachable)
    return "Couldn't reach ElevenLabs. Check your internet connection."
}

/** Why dictation failed, said to the person who dictated; the app shows it as it is. */
function dictationFailure(error: unknown) {
  if (error instanceof MissingPermission) return 'Add Speech to Text to your ElevenLabs key.'
  if (error instanceof TooSlow) return 'ElevenLabs took too long to answer.'
  return accountFailure(error) ?? "Couldn't turn this recording into text."
}

/** Why an answer could not be read aloud, said to the person who pressed the button. */
function readingFailure(error: unknown) {
  if (error instanceof MissingPermission) return 'Add Text to Speech to your ElevenLabs key.'
  if (error instanceof NotPlayed) return "Couldn't play the sound on this computer."
  if (error instanceof VoiceGone) return "This agent's ElevenLabs voice is no longer available."
  return accountFailure(error) ?? "Couldn't read this aloud."
}

export function registerAdminRoutes(
  app: Express,
  store: ReturnType<typeof voiceStore>,
  speech: ReturnType<typeof speechService>,
  logger: Logger,
  version: string,
  openBrowser: (url: string) => Promise<void>,
) {
  let keyResult: 'works' | 'refused' | 'unavailable' | 'missing' | null = null
  let keyMissing = ''
  let balance: { plan: string; used: number; limit: number } | null = null
  let balanceNote: 'missing' | 'unavailable' | null = null
  let balanceMissing = ''
  // Checks the key against the voice list, then reads the balance: what Check key and Save show.
  const checkKey = async (signal: AbortSignal) => {
    keyResult = null
    keyMissing = ''
    balance = null
    balanceNote = null
    balanceMissing = ''
    try {
      await speech.check(signal)
      keyResult = 'works'
    } catch (error) {
      keyResult =
        error instanceof MissingPermission
          ? 'missing'
          : error instanceof RefusedKey
            ? 'refused'
            : 'unavailable'
      if (error instanceof MissingPermission) keyMissing = error.permission ?? ''
      return
    }
    try {
      balance = await speech.balance(signal)
    } catch (error) {
      balanceNote = error instanceof MissingPermission ? 'missing' : 'unavailable'
      if (error instanceof MissingPermission) balanceMissing = error.permission ?? ''
    }
  }
  let previewResult = ''
  // The account's voices for the page's list. One load per saved key runs in the background, so a
  // slow list never holds up the settings read; a replaced key drops whatever the old one loads.
  let epoch = 0
  let voices: Array<{ id: string; name: string; detail: string }> | undefined
  let voicesFailed = false
  let voicesProblem = ''
  let loading = false
  const newKey = () => {
    epoch++
    voices = undefined
    voicesFailed = false
    voicesProblem = ''
    loading = false
  }
  const loadVoices = () => {
    if (!store.key() || voices || voicesFailed || loading) return
    const mine = epoch
    loading = true
    speech
      .list(undefined, undefined, AbortSignal.timeout(45_000))
      .then(
        (list) => {
          if (mine === epoch)
            voices = list.map(({ id, name, labels }) => ({
              id,
              name,
              detail: Object.values(labels).join(' · '),
            }))
        },
        (error) => {
          if (mine !== epoch) return
          voicesFailed = true
          voicesProblem = error instanceof MissingPermission ? error.message : ''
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
  app.get('/v1/speech-readiness', (_req, res) => {
    try {
      const state = store.key() ? { ready: true } : { ready: false, reason: MISSING_KEY }
      res.json({ dictation: state, speaking: state })
    } catch {
      res.status(500).json({ error: 'unavailable' })
    }
  })
  app.get('/v1/configuration', (_req, res) => {
    try {
      loadVoices()
      const body = {
        keySaved: Boolean(store.key()),
        keyResult,
        keyMissing,
        voicesProblem,
        balance,
        balanceNote,
        balanceMissing,
        permissions: PERMISSIONS,
        intro: store.intro(),
        assignments: store.assignments().map((one) => ({
          ...one,
          voiceName: voices?.find(({ id }) => id === one.voiceId)?.name.slice(0, 40),
        })),
        assignmentsHidden: 0,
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
        } else if (body.assignments.length > 0) {
          body.assignments.pop()
          body.assignmentsHidden++
        } else break
      }
      res.json(body)
    } catch {
      res.status(500).json({ error: 'unavailable' })
    }
  })
  app.post('/v1/transcribe', async (req, res) => {
    const request = new AbortController()
    res.once('close', () => request.abort())
    let recording: { path: string; bytes: number }
    try {
      const path: unknown = req.body?.file
      if (typeof path !== 'string') throw new Error()
      const found = await stat(path)
      if (!found.isFile()) throw new Error()
      recording = { path, bytes: found.size }
    } catch {
      return res.status(400).json({ error: "Couldn't read the recording." })
    }
    try {
      return res.json({ text: await speech.transcribe(recording, request.signal) })
    } catch (error) {
      return res.status(502).json({ error: dictationFailure(error) })
    }
  })
  app.get('/v1/speak', (_req, res) => {
    res.json({ used: speech.used() })
  })
  // One request for the whole reading, a line for each step; closing it stops the sound.
  app.post('/v1/speak', async (req, res) => {
    const request = new AbortController()
    res.once('close', () => request.abort())
    const { file, agent } = req.body ?? {}
    const say = (line: object) => res.write(JSON.stringify(line) + '\n')
    let playing = false
    const opened = () => {
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson' })
    }
    try {
      if (!nonBlank(agent?.slug) || !nonBlank(agent?.name)) throw new Error()
      const text = await readFile(String(file), 'utf8')
      if (!text.trim()) throw new Error()
      const { outcome } = await speech.read(agent, text, request.signal, () => {
        playing = true
        opened()
        say({ state: 'playing' })
      })
      if (!playing) {
        opened()
        say({ state: 'waiting' })
      }
      await outcome
      say({ state: 'played' })
    } catch (error) {
      if (!res.headersSent) return res.status(502).json({ error: readingFailure(error) })
      say({ error: readingFailure(error) })
    }
    res.end()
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
          await checkKey(request.signal)
          return res.json({ applied: true })
        case 'get-key':
          await openBrowser(KEYS_PAGE)
          return res.json({ applied: true })
        case 'check-key':
          if (!store.key()) break
          // Checking also loads the voice list again.
          newKey()
          await checkKey(request.signal)
          return res.json({ applied: true })
        case 'remove-key':
          store.removeKey()
          newKey()
          keyResult = null
          keyMissing = ''
          balance = null
          balanceNote = null
          balanceMissing = ''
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
            previewResult = await speech.preview(voiceId, text, request.signal)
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
