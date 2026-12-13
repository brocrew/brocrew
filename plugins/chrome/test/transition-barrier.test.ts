import { expect, it } from 'vitest'
import {
  createTransitionBarrier,
  OperationBlockedError,
} from '../src/shared/browser/browser-lease.js'

function gate() {
  let open!: () => void
  const wait = new Promise<void>((r) => {
    open = r
  })
  return { wait, open }
}

it('a transition waits for in-flight operations to drain, and refuses new ones meanwhile', async () => {
  const barrier = createTransitionBarrier()
  const events: string[] = []
  const g = gate()
  const op = barrier.runOp(async () => {
    await g.wait
    events.push('op done')
  })
  const transition = barrier.transition(async () => {
    events.push('transition')
  })
  await Promise.resolve()
  expect(barrier.isTransitioning()).toBe(true)
  expect(barrier.inFlight()).toBe(1)
  await expect(barrier.runOp(async () => 1)).rejects.toBeInstanceOf(OperationBlockedError)
  expect(events).toEqual([])
  g.open()
  await Promise.all([op, transition])
  expect(events).toEqual(['op done', 'transition'])
  expect(barrier.isTransitioning()).toBe(false)
  expect(await barrier.runOp(async () => 'ok')).toBe('ok')
})

it('a transition waits for every in-flight operation and runs one at a time', async () => {
  const barrier = createTransitionBarrier()
  const events: string[] = []
  const a = gate()
  const b = gate()
  const opA = barrier.runOp(() => a.wait)
  const opB = barrier.runOp(() => b.wait)
  const first = barrier.transition(async () => void events.push('first'))
  const second = barrier.transition(async () => void events.push('second'))
  a.open()
  await opA
  await Promise.resolve()
  expect(events).toEqual([])
  b.open()
  await Promise.all([opB, first, second])
  expect(events).toEqual(['first', 'second'])
})

it('a failed transition releases the barrier', async () => {
  const barrier = createTransitionBarrier()
  await expect(barrier.transition(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
  expect(barrier.isTransitioning()).toBe(false)
  expect(await barrier.runOp(async () => 'ok')).toBe('ok')
})
