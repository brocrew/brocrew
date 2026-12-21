import type { MessagePort } from 'node:worker_threads'
import { z, type ZodType } from 'zod'
import { readerWorkCallbacks } from './reader-work-callbacks'

/** The one message ReaderWorkerLifetime sends for a read, with the reader's own request and context. */
export function readMessage<Request extends ZodType, Context extends ZodType>(
  request: Request,
  context: Context,
) {
  return z.strictObject({
    type: z.literal('read'),
    id: z.number().int().positive().safe(),
    request,
    context,
    cancellation: z.instanceof(SharedArrayBuffer).refine((buffer) => buffer.byteLength === 4),
  })
}

/** Dispatch reader work while each engine keeps its own result and lifetime rules. */
export function listenForReaderWork<
  Message extends { id: number; cancellation: SharedArrayBuffer },
>(
  port: MessagePort,
  incoming: ZodType<Message>,
  close: () => void,
  read: (message: Message, callbacks: ReturnType<typeof readerWorkCallbacks>) => void,
): void {
  port.on('message', (message: unknown) => {
    if (
      typeof message === 'object' &&
      message !== null &&
      'type' in message &&
      message.type === 'close'
    ) {
      close()
      return
    }
    const parsed = incoming.safeParse(message)
    if (!parsed.success) {
      close()
      return
    }
    const { id, cancellation } = parsed.data
    const callbacks = readerWorkCallbacks(cancellation, (completed) =>
      port.postMessage({ type: 'progress', id, completed }),
    )
    read(parsed.data, callbacks)
  })
}
