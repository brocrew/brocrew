import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { expect, it, vi } from 'vitest'
import { verifyInAWorker } from '../src/main/database/sqlite/evidence/copy-check'

function worker(): { events: EventEmitter; native: Worker; terminate: ReturnType<typeof vi.fn> } {
  const events = new EventEmitter()
  const terminate = vi.fn(async () => 0)
  return {
    events,
    native: Object.assign(events, { terminate }) as unknown as Worker,
    terminate,
  }
}

it('holds a check result until the worker actually exits', async () => {
  const one = worker()
  const verifier = verifyInAWorker(() => one.native)
  let acknowledged = false
  const result = verifier.verify('/owned/copy.sqlite').then((answer) => {
    acknowledged = true
    return answer
  })
  one.events.emit('message', { kind: 'ok' })
  await Promise.resolve()
  expect(acknowledged).toBe(false)
  one.events.emit('exit', 0)
  expect(await result).toEqual({ kind: 'ok' })
  await verifier.stop()
  expect(one.terminate).not.toHaveBeenCalled()
})

it('retains the worker through stop until confirmed exit, then rejects later admission', async () => {
  const one = worker()
  const start = vi.fn(() => one.native)
  const verifier = verifyInAWorker(start)
  const result = verifier.verify('/owned/copy.sqlite')
  let stopped = false
  const stopping = verifier.stop().then(() => { stopped = true })
  await Promise.resolve()
  expect(one.terminate).toHaveBeenCalledTimes(1)
  expect(stopped).toBe(false)
  one.events.emit('message', { kind: 'ok' })
  one.events.emit('exit', 1)
  expect(await result).toEqual({
    kind: 'failed', message: 'its check was ended, as BroCrew is closing',
  })
  await stopping
  expect(stopped).toBe(true)
  expect(await verifier.verify('/owned/another.sqlite')).toEqual({
    kind: 'failed', message: 'its check was not started, as BroCrew is closing',
  })
  expect(start).toHaveBeenCalledTimes(1)
})
