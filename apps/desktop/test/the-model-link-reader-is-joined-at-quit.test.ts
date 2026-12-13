import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { expect, it, vi } from 'vitest'
import { modelLinkReaderIn } from '../src/main/db/session-model-reader'
import { ModelLink } from '../src/main/runtime/model-link'

const aMoment = () => new Promise((resolve) => setTimeout(resolve, 10))

it('closes the link reader only once its worker has exited, so no connection of it outlives the quit', async () => {
  let exit!: () => void
  const worker = new EventEmitter() as EventEmitter & { terminate: () => Promise<number> }
  worker.terminate = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        exit = () => {
          worker.emit('exit', 1)
          resolve(1)
        }
      }),
  )
  const reader = modelLinkReaderIn(() => worker as unknown as Worker)
  void reader.read().catch(() => {})
  let closed = false

  const closing = Promise.resolve(reader.close()).then(() => (closed = true))
  await aMoment()
  expect(closed).toBe(false)

  exit()
  await closing
  expect(closed).toBe(true)
})

it('waits for its reader to close when the host closes it', async () => {
  let finish!: () => void
  const reader = {
    read: () => new Promise<never>(() => {}),
    close: () => new Promise<void>((resolve) => (finish = resolve)),
  }
  const link = new ModelLink(
    {
      modelsWereLinked: () => false,
      unrecordedLaunches: () => [],
      linkUnrecordedModels: () => undefined,
      whatItRunsOn: () => null,
    },
    reader,
    () => null,
    () => {},
  )
  let closed = false

  const closing = Promise.resolve(link.close()).then(() => (closed = true))
  await aMoment()
  expect(closed).toBe(false)

  finish()
  await closing
  expect(closed).toBe(true)
})
