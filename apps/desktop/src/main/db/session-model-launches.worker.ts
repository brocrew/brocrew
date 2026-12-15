import Database from 'better-sqlite3'
import { parentPort, workerData } from 'node:worker_threads'
import { readUnrecordedLaunches } from '../database/sqlite/agents/session-models'
import { withOptionalIndexes } from './optional-indexes'

const port = parentPort
if (port) {
  try {
    const { file } = workerData as { file: string }
    // Not opened read-only, so the query keeps its index hints; query_only still stops any write.
    const database = new Database(file, { fileMustExist: true, timeout: 1000 })
    try {
      database.pragma('query_only = ON')
      database.pragma('cache_size = -4096')
      port.postMessage({ launches: readUnrecordedLaunches(withOptionalIndexes(database)) })
    } finally {
      database.close()
    }
  } catch (error) {
    port.postMessage({ failed: error instanceof Error ? error.message : String(error) })
  } finally {
    port.close()
  }
}
