import type { Worker, WorkerOptions } from 'node:worker_threads'
import type { AppDatabase } from '../db/connection'

const RETRY_AFTER_MS = 1000

export function startWorkspaceCheckpointing(
  database: AppDatabase,
  start: (options: WorkerOptions) => Worker,
  warn = (error: unknown) =>
    console.warn(
      'BroCrew could not start its background checkpoint. SQLite will checkpoint on the writer:',
      error,
    ),
): () => Promise<void> {
  const threshold = database.pragma('wal_autocheckpoint', { simple: true }) as number
  const options: WorkerOptions = {
    workerData: { maintenance: { kind: 'checkpoint', file: database.name, threshold } },
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
  }
  let current: Worker | undefined
  let exited = Promise.resolve()
  let retry: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let warned = false

  const retryAfter = (error: unknown): void => {
    if (stopped) return
    database.pragma(`wal_autocheckpoint = ${threshold}`)
    if (!warned) warn(error)
    warned = true
    retry = setTimeout(begin, RETRY_AFTER_MS).unref()
  }

  function begin(): void {
    let worker: Worker
    try {
      worker = start(options)
    } catch (error) {
      retryAfter(error)
      return
    }
    current = worker
    let failure: unknown
    worker.on('message', (message: { ok: boolean; error?: string }) => {
      if (!message.ok) failure = message.error
      else if (!stopped) {
        database.pragma('wal_autocheckpoint = 0')
        warned = false
      }
    })
    worker.once('error', (error) => {
      failure = error
    })
    exited = new Promise((resolve) => {
      worker.once('exit', (code) => {
        current = undefined
        resolve()
        retryAfter(failure ?? new Error(`The checkpoint worker exited with code ${code}.`))
      })
    })
  }

  begin()
  return () => {
    if (!stopped) {
      stopped = true
      clearTimeout(retry)
      current?.postMessage({ kind: 'stop' })
    }
    return exited
  }
}
