import { sampleWorkerMemoryAfterRead } from '../worker-memory'
import { parentPort, workerData } from 'node:worker_threads'
import { z } from 'zod'
import { WindowReadEngine } from './window-read-engine'
import { PostedAnswers } from '../window-answer-postings'
import { windowReadQuery } from '../database/window-read-protocol'
import { WindowReadUnavailable } from '../database/window-reads'

const options = z.object({ file: z.string().min(1), madeBy: z.string().min(1).optional() }).strict()
const request = z.discriminatedUnion('type', [
  z.object({ type: z.literal('close') }).strict(),
  z
    .object({
      type: z.literal('read'),
      id: z.number().int().positive().safe(),
      query: windowReadQuery,
      cancellation: z
        .instanceof(SharedArrayBuffer)
        .refine((buffer) => buffer.byteLength === Int32Array.BYTES_PER_ELEMENT)
        .optional(),
    })
    .strict(),
])

if (parentPort !== null) {
  const port = parentPort
  let engine: WindowReadEngine | undefined
  try {
    const { file, madeBy } = options.parse(workerData)
    engine = new WindowReadEngine(file, madeBy)
    port.postMessage({ type: 'ready' })
  } catch (error) {
    port.postMessage({
      type: 'unavailable',
      cause: error instanceof Error ? error.message : String(error),
    })
    port.close()
  }
  if (engine !== undefined) {
    const reader = engine
    const posted = new PostedAnswers()
    let atStart: NodeJS.CpuUsage | undefined
    const mark =
      process.env.BROCREW_WINDOW_READ_TIMING === '1'
        ? (id: number, phase: 'start' | 'end') => {
            try {
              // This thread's own processor time. A read that took long and used little waited.
              const cpu = process.threadCpuUsage(phase === 'end' ? atStart : undefined)
              if (phase === 'start') atStart = cpu
              const whole = phase === 'end' ? reader.wholeFoldsMade() : undefined
              port.postMessage({
                type: 'debug-window-read-timing',
                id,
                phase,
                atUs: Number(process.hrtime.bigint() / 1_000n),
                ...(phase === 'end' ? { cpu } : {}),
                ...(whole === undefined ? {} : { whole }),
              })
            } catch {
              // A failed timing send cannot turn a valid read into a failure.
            }
          }
        : undefined
    port.on('message', (incoming: unknown) => {
      const parsed = request.safeParse(incoming)
      if (!parsed.success || parsed.data.type === 'close') {
        reader.close()
        port.close()
        return
      }
      const { id, query, cancellation } = parsed.data
      const flag = cancellation === undefined ? undefined : new Int32Array(cancellation)
      try {
        let result: ReturnType<WindowReadEngine['read']>
        mark?.(id, 'start')
        try {
          result = reader.read(query, () => flag !== undefined && Atomics.load(flag, 0) !== 0)
        } finally {
          mark?.(id, 'end')
        }
        const { answer, seq, repeats } = posted.shrink(result)
        port.postMessage({
          type: 'read',
          id,
          result: answer,
          ...(seq === undefined ? {} : { seq }),
          ...(repeats === undefined ? {} : { repeats }),
        })
        posted.posted(result, seq)
      } catch (error) {
        port.postMessage({
          type: 'failed',
          id,
          cause: error instanceof Error ? error.message : String(error),
          reason:
            error instanceof WindowReadUnavailable
              ? (error.reason ?? 'worker-read-failed')
              : 'worker-read-failed',
        })
      } finally {
        sampleWorkerMemoryAfterRead()
      }
    })
  }
}
