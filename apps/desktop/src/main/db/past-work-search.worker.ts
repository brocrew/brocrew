import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { observeDatabaseMemory } from '../database-memory'
import '../worker-memory'
import { parentPort, workerData } from 'node:worker_threads'
import { z } from 'zod'
import { openReadOnlyDatabase } from './connection'
import { createSessionStore } from './session-store'
import { searchPastWork } from './past-work-search'
import { listenForReaderWork, readMessage } from './reader-worker-messages'
import { WORK_SEARCH_BOUNDS } from '../../shared/work-search'
import {
  pastWorkPartial,
  pastWorkRecentPoint,
  pastWorkTranscriptScope,
} from '../../shared/past-work-search'

const search = z
  .object({
    type: z.literal('search'),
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

const transcript = z
  .object({
    type: z.literal('transcript'),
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

const incoming = readMessage(z.discriminatedUnion('type', [search, transcript]), z.null())

if (parentPort !== null) {
  const port = parentPort
  const { file } = z.strictObject({ file: z.string().min(1) }).parse(workerData)
  // A read-only reader rarely meets a lock under WAL; when it does it answers busy or unavailable
  // after 1 s and is asked again, rather than holding a worker behind the writer.
  const db = openReadOnlyDatabase(file, 1000)
  db.pragma('cache_size = -4096')
  observeDatabaseMemory(db, 'past-work-search')
  let cancelled = () => false
  const stopped = new Error('The transcript reader is closing.')
  const store = createSessionStore(
    db,
    undefined,
    undefined,
    undefined,
    undefined,
    false,
    undefined,
    () => {
      if (cancelled()) throw stopped
    },
  )
  const readTranscript = db.transaction(
    (session: string, query: Parameters<typeof store.transcript>[1]) => {
      const walk = process.env.SCRATCH_QUIT_WALK
      if (walk && session === 'quit-walk-history') {
        writeFileSync(join(walk, 'reading.json'), JSON.stringify({ at: Date.now() }))
        if (process.env.SCRATCH_QUIT_MODE === 'reader-boundary') {
          // Return from the SQL statement just as Electron enters forced exit. The walk holds
          // one native call at the boundary so that an exit can meet in-flight SQLite work.
          db.function('scratch_quit_hold', () => {
            const idle = new Int32Array(new SharedArrayBuffer(4))
            const until = Date.now() + 50_000
            while (!existsSync(join(walk, 'forced-enter.json')) && Date.now() < until)
              Atomics.wait(idle, 0, 0, 10)
            Atomics.wait(idle, 0, 0, 80)
            return 1
          })
          db.prepare('SELECT scratch_quit_hold()').get()
        }
        if (process.env.SCRATCH_QUIT_MODE === 'reader-stall') {
          // Keep the already-started transaction in one native SQLite statement. This is an
          // injected stall, so it cannot be interpreted as the duration of a real transcript.
          db.prepare(
            `
            WITH RECURSIVE slow(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM slow WHERE n<1000000000)
            SELECT sum(n) AS total FROM slow
          `,
          ).get()
        }
      }
      return {
        readAt: Date.now(),
        lastExchange: store.lastExchange(session),
        ...store.transcript(session, query),
      }
    },
  )
  port.postMessage({ type: 'ready' })
  const close = () => port.close()
  listenForReaderWork(port, incoming, close, ({ id, request }, callbacks) => {
    cancelled = callbacks.cancelled
    try {
      const result =
        request.type === 'transcript'
          ? readTranscript(request.session, request.query)
          : request.source.file === file
            ? searchPastWork(db, store, request.caller, request.words, request.source)
            : { ok: false, reason: 'unavailable' }
      port.postMessage({ type: 'read', id, result })
    } catch (error) {
      if (error !== stopped) throw error
    }
  })
  port.once('close', () => {
    store.closePastWorkSearch()
    db.close()
  })
}
