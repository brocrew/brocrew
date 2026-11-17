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
        const answered = (reply: {
          kind?: string
          value?: EventTrimWrite
          error?: string
          code?: string
        }) => {
          if (reply.kind === 'stop') return
          port.off('message', answered)
          if (reply.error !== undefined)
            reject(Object.assign(new Error(reply.error), { code: reply.code }))
          else resolve(reply.value!)
        }
        port.on('message', answered)
        port.postMessage({ kind: 'trim-batch', batch })
      }),
  )
}
