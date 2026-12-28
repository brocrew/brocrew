import { stat } from 'node:fs/promises'
import type { Express } from 'express'
import type { engineStore } from './download.js'
import type { Engine } from './engine.js'
import { Unreadable } from './recording.js'
import type { transcriber } from './transcriber.js'

/** Computers report a little less than the memory they are sold with. */
const enough = (memory: number, gb: number) => memory >= (gb - 1) * 1e9

export function registerAdminRoutes(
  app: Express,
  {
    store,
    memory,
    needs,
    letGo,
    transcribe,
    version,
  }: {
    store: ReturnType<typeof engineStore>
    memory: number
    needs: Engine['memory']
    /** Ends the engine's program, so that its files can be deleted. */
    letGo: () => Promise<void>
    transcribe: ReturnType<typeof transcriber>
    version: string
  },
) {
  const tooSmall = !enough(memory, needs.least)
  const tight = !enough(memory, needs.easy)
  app.get('/healthz', (_req, res) => res.json({ ok: true, version }))
  app.get('/v1/configuration', (_req, res) =>
    res.json({
      speech: { ...store.state(), total: store.total },
      // Without a graphics chip to work on, the engine takes more.
      uses: process.platform === 'darwin' ? 3 : 4.5,
      // Said only where memory is short.
      ...(tight && {
        memory: { enough: !tooSmall, needed: needs.least, here: Math.round(memory / 2 ** 30) },
      }),
    }),
  )
  app.post('/v1/configuration', async (req, res) => {
    const { configRevision, payload } = req.body ?? {}
    if (!Number.isSafeInteger(configRevision) || configRevision < 0)
      return res.status(400).json({ error: 'invalid' })
    try {
      switch (payload?.action) {
        case 'download':
          if (tooSmall) break
          // It goes on behind the page, which reads how far it is.
          store.download()
          return res.json({ applied: true })
        case 'stop':
          await store.stop()
          return res.json({ applied: true })
        case 'delete':
          await store.remove(letGo)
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
    if (!store.files())
      return failed(
        409,
        store.state().state === 'downloading'
          ? 'Private Speech is still downloading.'
          : 'Download speech to text first, in Settings → Plugins → Private Speech.',
      )
    try {
      return res.json({ text: await transcribe(file, request.signal) })
    } catch (error) {
      if (request.signal.aborted) return
      return error instanceof Unreadable
        ? failed(415, "Private Speech can't read this kind of recording.")
        : failed(502, "Couldn't turn this recording into text. Try again.")
    }
  })
}
