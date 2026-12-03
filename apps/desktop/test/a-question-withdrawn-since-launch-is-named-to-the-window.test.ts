import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { aLibraryHost } from './helpers/files-library-fixture'

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

// Read as a window reads it: through the reader's own thread, which makes a store for each read.
it('the person’s list names how each question ended since this launch, and only since', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'fictional-withdrawn-'))
  const file = join(directory, 'fictional.sqlite')
  const db = openDatabase(file)
  applyMigrations(db, migrationsDir)
  const store = createSessionStore(db)
  /** A fictional conversation that asked the person one question. */
  const asked = (id: string, requestId: string, at: number): void => {
    store.create({ id, provider: 'codex', cwd: directory, approvalMode: 'ask', profileId: 'd' })
    store.append(
      id,
      0,
      { type: 'request_routed', requestId, to: 'a-person', parent: 'sess_pm' },
      at,
    )
  }
  const withdraws = (id: string, requestId: string, at: number): void => {
    store.append(id, 1, { type: 'question_withdrawn', requestId }, at)
  }
  /** A question about a piece, which ends when the piece is closed. */
  const askedAboutAPiece = (id: string, requestId: string, at: number): void => {
    store.create({ id, provider: 'codex', cwd: directory, approvalMode: 'ask', profileId: 'd' })
    store.append(
      id,
      0,
      {
        type: 'question_asked',
        requestId,
        prompt: 'A fictional question.',
        questions: [],
        piece: 'piece_fictional',
      },
      at,
    )
    store.append(
      id,
      1,
      { type: 'request_routed', requestId, to: 'a-person', parent: 'sess_pm' },
      at,
    )
  }
  asked('sess_before', 'req_before', 1_000)
  withdraws('sess_before', 'req_before', 2_000)

  const worker = await bundleAWorker('src/main/db/window-reader.worker.ts', directory, 'window.cjs')
  const reader = new WindowWorkerReader(new Worker(worker, { workerData: { file } }))
  const host = aLibraryHost(directory, {
    store,
    windowReader: { read: (query) => reader.read(query), close: () => reader.close() },
    afterFirstWindowLoad: new Promise<void>(() => {}),
    windowWriterStamp: windowWriterSampler(db, () => true),
    limitsWriterStamp: limitsWriterSampler(db, () => true),
  })
  const listed = () => host.readForWindow(() => host.questionsForAPerson())
  try {
    // Asked while the app runs: a start ends what was already open.
    asked('sess_now', 'req_now', Date.now())
    asked('sess_open', 'req_open', Date.now())
    askedAboutAPiece('sess_piece', 'req_piece', Date.now())
    await expect
      .poll(async () => (await listed()).rows.map((row) => row.request.requestId).sort())
      .toEqual(['req_now', 'req_open', 'req_piece'])

    withdraws('sess_now', 'req_now', Date.now() + 1)
    store.append(
      'sess_piece',
      2,
      { type: 'work_closed', piece: 'piece_fictional', by: null },
      Date.now() + 1,
    )

    await expect
      .poll(async () => (await listed()).rows.map((row) => row.request.requestId))
      .toEqual(['req_open'])
    const { ended } = (await listed()) as { ended?: { requestId: string; ending: string }[] }
    expect(ended).toHaveLength(2)
    expect(ended).toEqual(
      expect.arrayContaining([
        { requestId: 'req_now', ending: 'withdrawn' },
        { requestId: 'req_piece', ending: 'work-closed' },
      ]),
    )
  } finally {
    await host.closeAll()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
}, 60_000)
