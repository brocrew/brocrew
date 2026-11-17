import { parentPort } from 'node:worker_threads'
import type { EventTrimResult } from '../../lifecycle'
import { trimOldEvents, type EventTrimWrite } from './event-retention'

/** Called by the retained storage worker inside its existing parentPort condition. */
export async function trimWorkspaceHistory(file: string): Promise<EventTrimResult> {
  const port = parentPort!
  let stopped = false
  port.on('message', (message) => {
    if (message.kind === 'stop') stopped = true
  })
  return trimOldEvents(
    file,
    () => stopped,
    (batch) =>
      new Promise<EventTrimWrite>((resolve, reject) => {
        port.once('message', (reply) => {
          if (reply.error !== undefined)
            reject(Object.assign(new Error(reply.error), { code: reply.code }))
          else resolve(reply.value)
        })
        port.postMessage({ kind: 'trim-batch', batch })
      }),
  )
}
