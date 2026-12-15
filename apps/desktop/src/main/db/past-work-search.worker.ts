import { observeDatabaseMemory } from '../database-memory'
import '../worker-memory'
import { parentPort, workerData } from 'node:worker_threads'
import { z } from 'zod'
import { openReadOnlyDatabase } from './connection'
import { createSessionStore } from './session-store'
import { searchPastWork } from './past-work-search'
import { WORK_SEARCH_BOUNDS } from '../../shared/work-search'
import {
  pastWorkPartial,
  pastWorkRecentPoint,
  pastWorkTranscriptScope,
} from '../../shared/past-work-search'

const request = z
  .object({
    id: z.number().int().positive(),
    caller: z.string().min(1).max(200),
    words: z.string().max(200),
    source: z
      .object({
        file: z.string().min(1),
        profile: z.string().min(1).max(200).nullable(),
        externalVersion: z.number().int(),
        versions: z
          .array(z.tuple([z.string().max(200), z.number().int(), z.number().finite().optional()]))
          .max(WORK_SEARCH_BOUNDS.candidates),
        next: z.string().min(1).max(200).nullable(),
        transcript: pastWorkTranscriptScope.optional(),
        partial: pastWorkPartial.optional(),
        recent: z
          .object({
            after: pastWorkRecentPoint.nullable(),
            preview: z.literal(true).optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict()

const transcriptRequest = z
  .object({
    type: z.literal('transcript'),
    id: z.number().int().positive(),
    file: z.string().min(1),
    session: z.string(),
    query: z
      .object({
        back: z.number(),
        search: z.string().nullable(),
        from: z
          .discriminatedUnion('is', [
            z.object({ is: z.literal('a-person') }),
            z.object({ is: z.literal('this-app') }),
            z.object({ is: z.literal('a-conversation'), conversation: z.string() }),
          ])
          .optional(),
        since: z.number().optional(),
        until: z.number().optional(),
        before: z.number().optional(),
        about: z.string().optional(),
        kind: z.enum(['received', 'answers']).optional(),
      })
      .strict(),
  })
  .strict()

if (parentPort !== null) {
  const port = parentPort
  const { file, closing } = z
    .object({
      file: z.string().min(1),
      closing: z.instanceof(SharedArrayBuffer).optional(),
    })
    .strict()
    .parse(workerData)
  // A read-only reader rarely meets a lock under WAL; when it does it answers busy or unavailable
  // after 1 s and is asked again, rather than holding a worker behind the writer.
  const db = openReadOnlyDatabase(file, 1000)
  db.pragma('cache_size = -4096')
  observeDatabaseMemory(db, 'past-work-search')
  const shutdown = closing === undefined ? undefined : new Int32Array(closing)
  const cancelled = new Error('The transcript reader is closing.')
  const store = createSessionStore(
    db,
    undefined,
    undefined,
    undefined,
    undefined,
    false,
    undefined,
    () => {
      if (shutdown !== undefined && Atomics.load(shutdown, 0) !== 0) throw cancelled
    },
  )
  const readTranscript = db.transaction(
    (session: string, query: Parameters<typeof store.transcript>[1]) => ({
      readAt: Date.now(),
      lastExchange: store.lastExchange(session),
      ...store.transcript(session, query),
    }),
  )
  port.on('message', (value: unknown) => {
    if (typeof value === 'object' && value !== null && 'type' in value && value.type === 'close') {
      port.close()
      return
    }
    if (
      typeof value === 'object' &&
      value !== null &&
      'type' in value &&
      value.type === 'transcript'
    ) {
      const parsed = transcriptRequest.safeParse(value)
      if (parsed.success && parsed.data.file === file) {
        const { id, session, query } = parsed.data
        try {
          port.postMessage({ id, result: readTranscript(session, query) })
        } catch (error) {
          if (error !== cancelled) throw error
        }
        return
      }
    }
    const parsed = request.safeParse(value)
    if (!parsed.success || parsed.data.source.file !== file) {
      port.postMessage({
        id: typeof value === 'object' && value !== null && 'id' in value ? value.id : null,
        result: { ok: false, reason: 'unavailable' },
      })
      return
    }
    const { id, source, caller, words } = parsed.data
    port.postMessage({ id, result: searchPastWork(db, store, caller, words, source) })
  })
  port.once('close', () => {
    store.closePastWorkSearch()
    db.close()
  })
}
