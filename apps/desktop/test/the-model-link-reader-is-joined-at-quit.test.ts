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

const failingStore = {
  modelsWereLinked: () => false,
  unrecordedLaunches: () => [],
  linkUnrecordedModels: () => undefined,
  whatItRunsOn: () => ({ model: null }) as never,
}

/** A worker that never answers and whose termination fails. */
function aWorkerThatCannotBeStopped() {
  const worker = new EventEmitter() as EventEmitter & { terminate: () => Promise<number> }
  worker.terminate = vi.fn(() => Promise.reject(new Error('fictional terminate failed')))
  return worker as unknown as Worker
}

it('releases a waiter and rejects the link once when the deadline cannot stop the worker', async () => {
  const unhandled: unknown[] = []
  const hear = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', hear)
  try {
    const link = new ModelLink(
      failingStore,
      modelLinkReaderIn(aWorkerThatCannotBeStopped),
      () => null,
      () => {},
      30,
    )
    const linking = link.link(() => {})
    const failed = expect(linking).rejects.toThrow('did not answer in time')
    await Promise.resolve()
    const waiting = link.after('fictional-conversation')
    expect(waiting).not.toBeNull()

    await failed
    await waiting
    await aMoment()
    await aMoment()

    expect(link.after('fictional-conversation')).toBeNull()
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', hear)
  }
})

it('passes on a failure to stop the worker when the host closes the link', async () => {
  const link = new ModelLink(
    failingStore,
    modelLinkReaderIn(aWorkerThatCannotBeStopped),
    () => null,
    () => {},
  )
  void link.link(() => {}).catch(() => {})
  await Promise.resolve()

  await expect(link.close()).rejects.toThrow('fictional terminate failed')
})
