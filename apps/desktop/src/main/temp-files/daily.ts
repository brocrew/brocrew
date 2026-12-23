import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import type { KeptWhy } from '../../shared/storage'
import { logInfo } from '../logging/log'
import type { TempFilesCleared } from './clear'
import { tempFolder } from './folder'

const FIRST_AFTER_MS = 30_000
const EVERY_MS = 24 * 60 * 60 * 1000

export interface DailyTempFiles {
  /** What the last clearing kept and is still there, by name. */
  kept(): ReadonlyMap<string, KeptWhy>
  stop(): void
}

/** Clears the workspace's unused temp files on the storage worker: soon after a start, then daily. */
export function clearTempFilesDaily(
  data: string,
  start: (request: { kind: 'clear-temp-files'; data: string }) => Worker,
): DailyTempFiles {
  let kept: TempFilesCleared['kept'] = []
  let running: Worker | undefined
  const run = (): void => {
    if (running) return
    const worker = start({ kind: 'clear-temp-files', data })
    running = worker
    worker.once('message', (reply: { ok: boolean; value?: TempFilesCleared; error?: string }) => {
      if (!reply.ok || reply.value === undefined) {
        console.warn(`temp files were not cleared: ${reply.error ?? 'no answer'}`)
        return
      }
      kept = reply.value.kept
      const { cleared, held } = reply.value
      if (cleared.length + kept.length + held.length > 0)
        logInfo(
          'temp-files',
          `${cleared.length} unused deleted, ${kept.length} kept for unsaved work, ${held.length} in use`,
        )
    })
    worker.once('error', (error) => console.warn(`temp files were not cleared: ${error.message}`))
    worker.once('exit', () => {
      running = undefined
    })
  }
  let every: NodeJS.Timeout | undefined
  const first = setTimeout(() => {
    run()
    every = setInterval(run, EVERY_MS)
    every.unref()
  }, FIRST_AFTER_MS)
  first.unref()
  return {
    kept: () =>
      new Map(
        kept
          .filter(({ name }) => existsSync(join(tempFolder(data), name)))
          .map(({ name, why }) => [name, why]),
      ),
    stop: () => {
      clearTimeout(first)
      clearInterval(every)
      void running?.terminate()
    },
  }
}
