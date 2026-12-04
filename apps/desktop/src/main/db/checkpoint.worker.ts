import '../worker-memory'
import { parentPort, workerData } from 'node:worker_threads'
import { closeDatabase, openLogHolder } from './close-database'

const port = parentPort
if (port) {
  void (async () => {
    try {
      const { file } = workerData as { file: string }
      const database = openLogHolder(file)
      try {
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
