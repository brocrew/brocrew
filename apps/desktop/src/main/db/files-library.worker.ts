import '../worker-memory'
import { parentPort, workerData } from 'node:worker_threads'
import { z } from 'zod'
import { listenForReaderWork } from './reader-worker-messages'
import { FilesLibraryEngine } from './files-library-engine'
import { filesLibraryRequest, libraryReadContext } from '../../shared/files-library'

const options = z.object({ file: z.string().min(1) })
const incoming = z.object({
  type: z.literal('read'),
  id: z.number().int().positive().safe(),
  request: filesLibraryRequest,
  context: libraryReadContext,
  cancellation: z.instanceof(SharedArrayBuffer).refine((buffer) => buffer.byteLength === 4),
})
if (parentPort !== null) {
  const port = parentPort
  try {
    const engine = new FilesLibraryEngine(options.parse(workerData).file)
    port.postMessage({ type: 'ready' })
    const close = () => {
      engine.close()
      port.close()
    }
    listenForReaderWork(port, incoming, close, ({ id, request, context }, callbacks) => {
      port.postMessage({
        type: 'read',
        id,
        result: engine.read(request, context, callbacks.cancelled, callbacks.progress),
      })
    })
    port.on('close', () => engine.close())
  } catch {
    port.close()
  }
}
