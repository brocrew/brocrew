import { app, BrowserWindow } from 'electron'
import { statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as pause } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import type { AppDatabase } from './db/connection'
import type { SessionStore } from './db/session-store'

type Mode = 'stand-in' | 'active'
type Span = { start: number; end: number }
const inputs = () => {
  const root = process.env.CARD359_WIN_ROOT
  const mode = process.env.CARD359_WIN_MODE
  const rate = Number(process.env.CARD359_WIN_RATE)
  const seconds = Number(process.env.CARD359_WIN_SECONDS)
  if (process.platform !== 'win32' || !root || (mode !== 'stand-in' && mode !== 'active') ||
      (rate !== 21 && rate !== 125) || ![8, 90].includes(seconds))
    throw new Error('Expected the Windows Card 359 measurement inputs.')
  return { root, mode, rate, seconds }
}
const paths = (root: string) => ({
  home: join(root, 'home'),
  appData: join(root, 'appData'),
  userData: join(root, 'data'),
  sessionData: join(root, 'data'),
  temp: join(root, 'tmp'),
} as const)

let store: SessionStore | undefined
const session = 'sess_card359_fiction'
const rendererReader = `
(() => {
  const api = window.api?.runtime
  if (!api) throw new Error('no renderer API')
  const latency = [], paintGaps = []
  let previous, running = true, frame, reads = 0, refused = 0, failed = 0, call
  function paint(now) {
    if (!running) return
    if (previous !== undefined) paintGaps.push(now - previous)
    previous = now
    frame = requestAnimationFrame(paint)
  }
  frame = requestAnimationFrame(paint)
  const interval = setInterval(() => {
    if (call) return
    const began = performance.now()
    const command = [() => api.latestHistory({ sessionId: 'sess_card359_fiction' }),
      () => api.listConversations(), () => api.personsQueue()][reads++ % 3]
    call = Promise.resolve().then(command).then(result => {
      if (!result || 'refused' in result) refused++
      latency.push(performance.now() - began)
    }, () => { failed++ }).finally(() => { call = undefined })
  }, 250)
  window.card359Finish = async () => {
    running = false
    clearInterval(interval)
    cancelAnimationFrame(frame)
    await call
    delete window.card359Finish
    return { reads, refused, failed, latency, paintGaps, visibility: document.visibilityState }
  }
  return document.visibilityState
})()
`
const standIn = `
const { workerData, parentPort } = require('node:worker_threads')
const Database = require(workerData.binding)
const stop = new Int32Array(workerData.stop)
const db = new Database(workerData.file, { readonly: true, timeout: 0 })
const latest = db.prepare('SELECT ordinal, payload FROM events WHERE session_id = ? ORDER BY ordinal DESC LIMIT 200')
let snapshots = 0, errors = 0, step = 0
parentPort.postMessage({ ready: true })
while (Atomics.load(stop, 0) === 0) {
  try {
    db.exec('BEGIN')
    latest.all(workerData.session)
    Atomics.wait(stop, 0, 0, 5 + (step++ % 10) * 5)
    db.exec('COMMIT')
    snapshots++
  } catch { errors++; try { db.exec('ROLLBACK') } catch {} }
  Atomics.wait(stop, 0, 0, 20)
}
db.close()
parentPort.postMessage({ snapshots, errors })
`
function summarize(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b)
  const percentile = (q: number) => ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * q))] ?? 0
  return {
    count: ordered.length, p50: percentile(0.5), p95: percentile(0.95),
    p99: percentile(0.99), max: ordered.at(-1) ?? 0,
    over200: ordered.filter((ms) => ms > 200).length,
    over250: ordered.filter((ms) => ms > 250).length,
  }
}

async function windowReady(mode: Mode) {
  const deadline = performance.now() + 45_000
  while (performance.now() < deadline) {
    const window = BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed())
    if (window?.webContents.isLoading() === false) {
      if (mode === 'active' && !window.isFocused()) {
        window.show()
        window.focus()
      }
      const bridge = await window.webContents.executeJavaScript(
        'Boolean(window.api?.runtime?.latestHistory && window.api?.runtime?.personsQueue)',
      ).catch(() => false)
      if (bridge && (mode === 'stand-in' || (window.isVisible() && window.isFocused())))
        return window
    }
    await pause(100)
  }
  throw new Error('Expected the application window and its normal preload API.')
}

async function measure(database: AppDatabase) {
  const { root, mode, rate, seconds } = inputs()
  const file = join(root, 'data', 'brobot2.sqlite')
  if (database.name.toLowerCase() !== file.toLowerCase() || store === undefined)
    throw new Error('The active writer is outside the measurement workspace.')
  const writer = store
  writer.create({ id: session, provider: 'codex', approvalMode: 'ask', cwd: join(root, 'work'), profileId: 'default' })
  writer.append(session, writer.nextOrdinal(session), { type: 'user_turn', text: 'Fictional Windows timing turn.' }, Date.now())
  const window = await windowReady(mode)
  const listed = await window.webContents.executeJavaScript(
    "(async () => { const result = await window.api.runtime.listConversations(); return Boolean(result && !('refused' in result)) })()",
  )
  if (!listed) throw new Error('The application did not complete its first real list.')
  let worker: Worker | undefined
  let workerResult: Promise<{ snapshots: number; errors: number }> | undefined
  const stop = new Int32Array(new SharedArrayBuffer(4))
  if (mode === 'stand-in') {
    const locator = createRequire(join(app.getAppPath(), 'package.json'))
    worker = new Worker(standIn, {
      eval: true, workerData: { binding: locator.resolve('better-sqlite3'), file, session, stop: stop.buffer },
    })
    await new Promise<void>((resolve, reject) => {
      worker!.once('message', (message) => message.ready ? resolve() : reject(new Error('Stand-in did not start.')))
      worker!.once('error', reject)
      worker!.once('exit', (code) => reject(new Error('Stand-in exited before ready: ' + code)))
    })
    workerResult = new Promise((resolve, reject) => {
      worker!.once('message', resolve)
      worker!.once('error', reject)
    })
    void workerResult.catch(() => {})
  } else if (await window.webContents.executeJavaScript(rendererReader) !== 'visible') {
    throw new Error('The renderer did not report visible.')
  }
  const commits: Span[] = []
  const beats: number[] = []
  const overlaps: number[] = []
  const begin = performance.now()
  let previous = begin
  let lastCommit = 0
  let walPeakBytes = 0
  let focusSamples = 0
  let focusedSamples = 0
  let aboveMs = 0
  let walAt = begin
  const beat = () => {
    const now = performance.now()
    const late = Math.max(0, now - previous - 10)
    beats.push(late)
    if (late > 200) {
      let longest = 0
      while (lastCommit < commits.length && commits[lastCommit].end <= previous) lastCommit++
      for (let n = lastCommit; n < commits.length; n++) {
        const commit = commits[n]
        if (commit.start >= now) break
        longest = Math.max(longest, Math.min(now, commit.end) - Math.max(previous, commit.start))
      }
      overlaps.push(longest)
    }
    previous = now
  }
  const sampleWal = () => {
    const now = performance.now()
    const size = statSync(file + '-wal', { throwIfNoEntry: false })?.size ?? 0
    walPeakBytes = Math.max(walPeakBytes, size)
    if (size > 8 * 1024 * 1024) aboveMs += now - walAt
    walAt = now
    focusSamples++
    if (window.isVisible() && window.isFocused() && !window.isMinimized()) focusedSamples++
  }
  const ticker = setInterval(beat, 10)
  const sampler = setInterval(sampleWal, 50)
  const intendedRows = rate * seconds
  let ordinal = writer.nextOrdinal(session)
  let streamEnd = begin
  try {
    for (let index = 0; index < intendedRows; index++) {
      const due = begin + index * 1000 / rate
      const wait = due - performance.now()
      if (wait > 0) await pause(wait)
      const text = index % 20 === 0
        ? `fictional tool output ${index} `.repeat(120)
        : `made-up words ${index} `.repeat(24)
      const start = performance.now()
      writer.append(session, ordinal++, { type: 'assistant_message', text }, Date.now())
      commits.push({ start, end: performance.now() })
    }
    await pause(Math.max(0, begin + seconds * 1000 - performance.now()))
    streamEnd = performance.now()
    beat()
    sampleWal()
  } finally {
    clearInterval(ticker)
    clearInterval(sampler)
    Atomics.store(stop, 0, 1)
    Atomics.notify(stop, 0)
  }
  try {
    const renderer = mode === 'active'
      ? await window.webContents.executeJavaScript('window.card359Finish()')
      : null
    const reader = workerResult === undefined ? null : await workerResult
    const written = database.prepare(
      'SELECT count(*) AS n FROM events WHERE session_id = ? AND type = ?',
    ).get(session, 'assistant_message') as { n: number }
    if (written.n !== intendedRows || beats.length === 0 ||
        (mode === 'active' && (!renderer || renderer.reads < seconds || renderer.failed !== 0 ||
          renderer.paintGaps.length < seconds || renderer.visibility !== 'visible' ||
          focusedSamples < focusSamples * 0.9)) ||
        (mode === 'stand-in' && (!reader || reader.snapshots === 0)))
      throw new Error('The measurement did not exercise the expected write and reader paths.')
    return {
      mode, rate, seconds, rows: written.n, streamMs: streamEnd - begin, focusSamples, focusedSamples,
      synchronous: database.pragma('synchronous', { simple: true }),
      autoCheckpoint: database.pragma('wal_autocheckpoint', { simple: true }),
      appendMs: summarize(commits.map(({ start, end }) => end - start)), mainLatenessMs: summarize(beats),
      over200MainGapsMaxAppendOverlapMs: overlaps,
      walPeakBytes, walMsAbove8MiB: aboveMs, reader,
      renderer: renderer && {
        reads: renderer.reads, refused: renderer.refused, failed: renderer.failed,
        ipcMs: summarize(renderer.latency), frameGapMs: summarize(renderer.paintGaps),
      },
    }
  } finally {
    await worker?.terminate()
  }
}

export const windowsProbe = {
  setPaths() {
    const { root } = inputs()
    for (const [name, path] of Object.entries(paths(root))) {
      app.setPath(name as keyof ReturnType<typeof paths>, path)
      if (app.getPath(name as keyof ReturnType<typeof paths>) !== path)
        throw new Error('Could not isolate the measurement app paths.')
    }
    app.setName('BroCrew Card 359 measurement')
  },
  writer(value: SessionStore) { store = value },
  start(database: AppDatabase) {
    const { root } = inputs()
    void measure(database).then((result) => {
      writeFileSync(join(root, 'receipt.json'), JSON.stringify(result))
      app.quit()
    }).catch((error: unknown) => {
      console.error('CARD359_WINDOWS_INCOMPLETE', error)
      app.exit(1)
    })
  },
}

