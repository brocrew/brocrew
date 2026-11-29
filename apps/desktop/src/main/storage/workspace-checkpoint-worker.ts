import type { MessagePort } from 'node:worker_threads'
import Database from 'better-sqlite3'

// The native auto-checkpoint runs in COMMIT. Poll the same frame threshold on the worker so
// the writer never waits for checkpoint work, and retry incomplete checkpoints after readers leave.
const CHECK_EVERY_MS = 250

export async function checkpointWorkspace(
  port: MessagePort,
  file: string,
  threshold: number,
): Promise<void> {
  const database = new Database(file, { fileMustExist: true, timeout: 0 })
  try {
    database.pragma('schema_version', { simple: true })
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        clearInterval(timer)
        resolve()
      }
      const timer = setInterval(() => {
        try {
          const [status] = database.pragma('wal_checkpoint(NOOP)') as {
            busy: number
            log: number
            checkpointed: number
          }[]
          if (status && !status.busy && status.log >= threshold && status.log > status.checkpointed)
            database.pragma('wal_checkpoint(PASSIVE)')
        } catch (error) {
          if ((error as { code?: string }).code === 'SQLITE_BUSY') return
          clearInterval(timer)
          port.off('message', finish)
          reject(error)
        }
      }, CHECK_EVERY_MS)
      port.once('message', finish)
      port.postMessage({ ok: true })
    })
  } finally {
    database.close()
  }
}
