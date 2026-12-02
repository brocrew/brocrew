// Card 852 probe, not for landing (W4.1430.294.24): the 1 Dec card 852 workload on today's main.
// Commit pauses and WAL size with SQLite's own checkpoint at today's threshold (1000 pages) and
// smaller ones, while a second thread takes repeated read snapshots. Fictional data only.
import { appendFileSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { openDatabase, WAL_SIZE_LIMIT_BYTES } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')
const SECONDS = Number(process.env.CARD852_SECONDS ?? 90)

const READER = `
const { workerData, parentPort } = require('node:worker_threads')
const Database = require(workerData.binding)
const stop = new Int32Array(workerData.stop)
const db = new Database(workerData.file, { readonly: true, timeout: 0 })
const latest = db.prepare('SELECT ordinal, payload FROM events WHERE session_id = ? ORDER BY ordinal DESC LIMIT 200')
let snapshots = 0, errors = 0, longest = 0, i = 0
while (Atomics.load(stop, 0) === 0) {
  const began = performance.now()
  try {
    db.exec('BEGIN')
    latest.all(workerData.session)
    Atomics.wait(stop, 0, 0, 5 + (i++ % 10) * 5)
    db.exec('COMMIT')
    snapshots++
  } catch (error) { errors++; try { db.exec('ROLLBACK') } catch {} }
  longest = Math.max(longest, performance.now() - began)
  Atomics.wait(stop, 0, 0, 20)
}
db.close()
parentPort.postMessage({ snapshots, errors, longest })
`

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0

async function stream(pages: number, rowsPerSecond: number, run: number): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'fictional-card852-'))
  const file = join(root, 'workspace.sqlite')
  const db = openDatabase(file)
  let reader: Worker | undefined
  try {
    applyMigrations(db, migrationsFolder)
    db.pragma(`wal_autocheckpoint = ${pages}`)
    let clock = 1
    const store = createSessionStore(db, () => clock++)
    const session = 'sess_fictional_852'
    store.create({ id: session, provider: 'codex', cwd: root, approvalMode: 'ask', profileId: 'default' })
    const stop = new SharedArrayBuffer(4)
    reader = new Worker(READER, {
      eval: true,
      workerData: { binding: createRequire(import.meta.url).resolve('better-sqlite3'), file, session, stop },
    })
    const readerDone = new Promise<{ snapshots: number; errors: number; longest: number }>(
      (resolve) => reader!.once('message', resolve),
    )
    const walBytes = () => statSync(`${file}-wal`, { throwIfNoEntry: false })?.size ?? 0
    let walPeak = 0
    let samplesAbove = 0
    let samples = 0
    const sampler = setInterval(() => {
      const size = walBytes()
      walPeak = Math.max(walPeak, size)
      samples++
      if (size > WAL_SIZE_LIMIT_BYTES) samplesAbove++
    }, 50)
    const commits: number[] = []
    let busy = 0
    let ordinal = 0
    const began = performance.now()
    const end = began + SECONDS * 1000
    while (performance.now() < end) {
      const due = began + (ordinal * 1000) / rowsPerSecond
      const wait = due - performance.now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      const text =
        ordinal % 20 === 0
          ? `fictional tool output ${String(ordinal)} `.repeat(120)
          : `made-up words ${String(ordinal)} `.repeat(24)
      const event = { type: 'assistant_text', text } as never
      const t = performance.now()
      try {
        store.append(session, ordinal, event, clock++)
      } catch (error) {
        if (/busy|locked/i.test(String(error))) busy++
        else throw error
      }
      commits.push(performance.now() - t)
      ordinal++
    }
    clearInterval(sampler)
    Atomics.store(new Int32Array(stop), 0, 1)
    Atomics.notify(new Int32Array(stop), 0)
    const read = await readerDone
    const sorted = [...commits].sort((a, b) => a - b)
    const result = {
      pages, run, rowsPerSecond, seconds: SECONDS, platform: process.platform,
      synchronous: db.pragma('synchronous', { simple: true }),
      autoCheckpoint: db.pragma('wal_autocheckpoint', { simple: true }),
      rows: commits.length, busy,
      commitMaxMs: +sorted.at(-1)!.toFixed(3),
      commitP99Ms: +percentile(sorted, 0.99).toFixed(3),
      commitP999Ms: +percentile(sorted, 0.999).toFixed(3),
      over50: commits.filter((ms) => ms > 50).length,
      over100: commits.filter((ms) => ms > 100).length,
      over200: commits.filter((ms) => ms > 200).length,
      top5: sorted.slice(-5).map((ms) => +ms.toFixed(1)),
      walPeakBytes: walPeak,
      walSecondsAboveLimit: +((samplesAbove * 50) / 1000).toFixed(2),
      walSamples: samples,
      reader: { ...read, longest: +read.longest.toFixed(3) },
    }
    appendFileSync(process.env.CARD852_OUT ?? join(tmpdir(), 'card852.jsonl'), JSON.stringify(result) + '\n')
    expect(result.rows).toBeGreaterThan(0)
  } finally {
    await reader?.terminate()
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

// A first, unrecorded warm case keeps cold-start effects out of the arms (1 Dec's 3.4 s outlier).
it('warms the runner', () => stream(1000, 125, -1).then(() => undefined), 120_000)
// Confirmation run: today's 1000 against 250 only, four interleaved pairs per rate.
const order = [1000, 250, 250, 1000, 1000, 250, 250, 1000]
let run = 0
for (const rate of [125, 21])
  for (const pages of order) {
    const at = run++
    it(`${String(pages)} pages at ${String(rate)} rows/s (run ${String(at)})`, () => stream(pages, rate, at), (SECONDS + 60) * 1000)
  }
