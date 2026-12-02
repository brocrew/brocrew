import './worker-memory'
import Database from 'better-sqlite3'
import { parentPort, workerData } from 'node:worker_threads'
import { closeDatabase } from './db/close-database'

const port = parentPort
if (port) {
  void (async () => {
    try {
      const { file } = workerData as { file: string }
      const database = new Database(file, { fileMustExist: true })
      try {
        // The constructor alone need not join the WAL. Read the schema before main closes.
        database.pragma('schema_version', { simple: true })
        const go = new Promise<{ checkpoint: boolean }>((resolve) => {
          port.once('message', resolve)
        })
        port.postMessage({ ready: true })
        if ((await go).checkpoint) closeDatabase(database)
      } finally {
        if (database.open) database.close()
      }
      port.postMessage({ ok: true })
    } catch (error) {
      port.postMessage({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      port.close()
    }
  })()
}
