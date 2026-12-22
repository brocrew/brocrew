import '../worker-memory'
import { parentPort, workerData } from 'node:worker_threads'
import { z } from 'zod'
import { LimitsReadEngine } from './limits-read-engine'
import { limitsReadInput, LimitsReadUnavailable } from '../database/limits-read-protocol'
import { listenForReaderWork, readMessage } from './reader-worker-messages'

const options = z.object({ file: z.string().min(1) }).strict()

if (parentPort !== null) {
  const port = parentPort
  let engine: LimitsReadEngine | undefined
  try {
    engine = new LimitsReadEngine(options.parse(workerData).file)
  } catch {
    // It never says ready: the reader is told the worker failed when it exits.
    port.close()
  }
  if (engine !== undefined) {
    const reader = engine
    port.postMessage({ type: 'ready' })
    const close = () => {
      reader.close()
      port.close()
    }
    listenForReaderWork(port, readMessage(limitsReadInput, z.null()), close, ({ id, request }) => {
      try {
        port.postMessage({ type: 'read', id, result: reader.read(request) })
      } catch (error) {
        const refused =
          error instanceof LimitsReadUnavailable && error.why === 'overflow' ? 'overflow' : 'failed'
        port.postMessage({ type: 'read', id, result: { refused } })
      }
    })
  }
}
