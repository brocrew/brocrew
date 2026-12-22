import { afterEach, expect, it } from 'vitest'
import { filesLibraryFixture } from './helpers/files-library-fixture'
import { startAWindowReader } from './helpers/start-a-window-reader'
import { aJobMade } from './lib/scheduling-calls-fixture'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

/**
 * The window worker reads a conversation's scheduling rows (card 1512), so main need not read them
 * the first time it plans the conversation's jobs. The rows it answers are the rows main's own
 * read gives, in the same order and with the same cut.
 */
it('reads a conversation’s scheduling rows in the worker exactly as the store reads them', async () => {
  const f = filesLibraryFixture()
  cleanup.push(() => f.close())
  f.owner('holder')
  let ordinal = f.store.nextOrdinal('holder')
  const put = (type: string, payload: object, at: number) =>
    f.db
      .prepare(
        `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         VALUES (?, 'holder', 0, ?, ?, ?, ?)`,
      )
      .run(`row-${String(ordinal)}`, ordinal++, type, JSON.stringify(payload), at)
  const job = { id: 'job-a', schedule: '45 14 28 9 *', recurring: false }
  put('launched', { type: 'launched' }, 1)
  put('assistant_message', { type: 'assistant_message', text: 'unrelated' }, 2)
  put('scheduled_work', { type: 'scheduled_work', ...aJobMade(job, 'toolu_1', 10) }, 12)
  put('status', { type: 'status', state: 'working' }, 13)
  put('status', { type: 'status', state: 'ended' }, 20)
  const reader = await startAWindowReader(f.file, f.directory, 'schedule-evidence.cjs')
  cleanup.push(() => reader.close())

  const read = await reader.read({ kind: 'schedule-evidence', sessionId: 'holder' })

  expect(read).toEqual({ kind: 'schedule-evidence', ...f.store.scheduleEvidenceRows('holder') })
  expect(read).toMatchObject({
    rows: [{ rowType: 'launched' }, { rowType: 'scheduled_work' }, { rowType: 'status' }],
    cut: false,
  })
  expect(await reader.read({ kind: 'schedule-evidence', sessionId: 'nobody' })).toEqual({
    kind: 'schedule-evidence',
    rows: [],
    cut: false,
  })
})
