import { stat } from 'node:fs/promises'
import type { Express } from 'express'
import type { agentVoices } from '../../shared/speaking/agent-voices.js'
import { NotPlayed, SpeechError } from '../../shared/speaking/errors.js'
import { nonBlank, readAloud } from '../../shared/speaking/route.js'
import type { speechService } from '../../shared/speaking/speech.js'
import voices from '../voices/voices.json' with { type: 'json' }
import { downloadReadiness, type engineStore } from './download.js'
import { NotStarted, type engineProgram } from './program.js'
import { Unreadable } from './recording.js'
import type { transcriber } from './transcriber.js'
import { CouldNotStart, NotDownloaded } from './voice-maker.js'

/** A part of this plugin, which the person downloads and deletes apart from the other. */
interface Part {
  store: ReturnType<typeof engineStore>
  running: ReturnType<typeof engineProgram>
}
const COULD_NOT_START = "Private Speech couldn't start. Close other programs and try again."

const speechDownloadReason = (downloading: boolean) =>
  downloading
    ? 'Private Speech is still downloading.'
    : 'Download speech to text first, in Settings → Plugins → Private Speech.'
const voicesDownloadReason = (downloading: boolean) =>
  downloading
    ? 'The voices are still downloading.'
    : 'Download the voices first, in Settings → Plugins → Private Speech.'

function partReadiness(
  { store }: Part,
  reason: (downloading: boolean) => string,
): { ready: true } | { ready: false; reason: string } {
  const state = downloadReadiness(store)
  return state.ready ? { ready: true } : { ready: false, reason: reason(state.downloading) }
}

/** Why an answer could not be read aloud, said to the person who pressed the button. */
function readingFailure(error: unknown) {
  if (error instanceof NotDownloaded) return voicesDownloadReason(error.downloading)
  if (error instanceof CouldNotStart) return COULD_NOT_START
  if (error instanceof NotPlayed) return "Couldn't play the sound on this computer."
  return "Couldn't read this aloud."
}

export function registerAdminRoutes(
  app: Express,
  {
    parts,
    transcribe,
    speech,
    chosen,
    speaks,
    version,
  }: {
    parts: { speech: Part; voices: Part }
    transcribe: ReturnType<typeof transcriber>
    speech: ReturnType<typeof speechService>
    chosen: ReturnType<typeof agentVoices>
    /** Whether this computer's plugin has voices. */
    speaks: boolean
    version: string
  },
) {
  /** How the last try of a voice went. */
  let sample = ''
  app.get('/healthz', (_req, res) => res.json({ ok: true, version }))
  app.get('/v1/speech-readiness', (_req, res) =>
    res.json({
      dictation: partReadiness(parts.speech, speechDownloadReason),
      ...(speaks && { speaking: partReadiness(parts.voices, voicesDownloadReason) }),
    }),
  )
  app.get('/v1/configuration', (_req, res) =>
    res.json({
      speech: { ...parts.speech.store.state(), total: parts.speech.store.total },
      // GB of memory. Without a graphics chip to work on, the engine takes more.
      uses: { speech: process.platform === 'darwin' ? 3 : 4.5, voices: 4 },
      ...(speaks && {
        voices: { ...parts.voices.store.state(), total: parts.voices.store.total },
      }),
      list: voices,
      assignments: chosen.assignments().map(({ slug, name, voiceId }) => ({
        slug,
        name,
        voiceName: voices.find(({ id }) => id === voiceId)?.name ?? voiceId,
      })),
      sample,
    }),
  )
  const aloud = readAloud(speech, readingFailure)
  app.get('/v1/speak', aloud.standing)
  app.post('/v1/speak', aloud.read)
  app.post('/v1/configuration', async (req, res) => {
    const { configRevision, payload } = req.body ?? {}
    if (!Number.isSafeInteger(configRevision) || configRevision < 0)
      return res.status(400).json({ error: 'invalid' })
    const { action, part, slug, voiceId, text } = payload ?? {}
    const request = new AbortController()
    res.once('close', () => request.abort())
    try {
      if (action === 'remove-voice' && nonBlank(slug)) {
        chosen.remove(slug)
        return res.json({ applied: true })
      }
      if (action === 'try-voice' && nonBlank(voiceId) && nonBlank(text)) {
        sample = await speech
          .preview(voiceId, text, request.signal)
          .catch((error) =>
            error instanceof SpeechError ? readingFailure(error) : "Couldn't try the voice.",
          )
        return res.json({ applied: true })
      }
      if (part !== 'speech' && part !== 'voices') return res.status(400).json({ error: 'invalid' })
      const { store, running } = parts[part as keyof typeof parts]
      switch (action) {
        case 'download':
          // It goes on behind the page, which reads how far it is.
          store.download()
          return res.json({ applied: true })
        case 'stop':
          await store.stop()
          return res.json({ applied: true })
        case 'delete':
          // Its program ends first, so that its files can be deleted.
          await store.remove(running.stop)
          return res.json({ applied: true })
      }
      return res.status(400).json({ error: 'invalid' })
    } catch {
      return res.status(500).json({ error: 'unavailable' })
    }
  })
  app.post('/v1/transcribe', async (req, res) => {
    const request = new AbortController()
    res.once('close', () => request.abort())
    const failed = (status: number, error: string) => res.status(status).json({ error })
    const file: unknown = req.body?.file
    const found = typeof file === 'string' ? await stat(file).catch(() => undefined) : undefined
    if (typeof file !== 'string' || !found?.isFile())
      return failed(400, "Couldn't read the recording.")
    const readiness = partReadiness(parts.speech, speechDownloadReason)
    if (!readiness.ready) return failed(409, readiness.reason)
    try {
      return res.json({ text: await transcribe(file, request.signal) })
    } catch (error) {
      if (request.signal.aborted) return
      if (error instanceof Unreadable)
        return failed(415, "Private Speech can't read this kind of recording.")
      return error instanceof NotStarted
        ? failed(503, COULD_NOT_START)
        : failed(502, "Couldn't turn this recording into text. Try again.")
    }
  })
}
