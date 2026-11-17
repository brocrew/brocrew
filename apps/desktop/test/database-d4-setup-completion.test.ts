import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeSetupService, CLAUDE_SETUP_BOUNDS } from '../src/main/providers/claude/setup-service'

class Child extends EventEmitter {
  readonly pid = 70123
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
}
function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const services: ClaudeSetupService[] = []
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()))
  vi.useRealTimers()
})
function setup() {
  const child = new Child()
  const service = new ClaudeSetupService({
    platform: 'darwin', findProgram: () => '/fictional/tools/cli',
    spawn: () => child, stop: () => {},
  }, { ...CLAUDE_SETUP_BOUNDS, stopMs: 10 })
  services.push(service)
  return { service, child }
}

describe('setup joins accepted completion saves', () => {
  it('waits for the callback before success, retains the operation, and ignores duplicate close', async () => {
    const { service, child } = setup()
    const save = deferred()
    const order: string[] = []
    const completed = vi.fn(() => { order.push('save admitted'); return save.promise })
    service.onCompleted(completed)
    const terminal = deferred()
    service.onState((state) => {
      if (state.phase === 'signed-in') {
        order.push('success')
        terminal.resolve()
      }
    })
    try {
      service.signIn()
      child.emit('close', 0)
      child.emit('close', 0)
      expect(completed).toHaveBeenCalledOnce()
      expect(order).toEqual(['save admitted'])
      expect(service.busy).toBe(true)
      expect(service.signIn()).toEqual({ ok: false, reason: 'busy' })
      save.resolve()
      await terminal.promise
      expect(order).toEqual(['save admitted', 'success'])
      expect(service.busy).toBe(false)
    } finally { save.resolve() }
  })

  it('joins the same close obligation beyond the child-stop timeout', async () => {
    vi.useFakeTimers()
    const { service, child } = setup()
    const save = deferred()
    service.onCompleted(() => save.promise)
    service.signIn()
    child.emit('close', 0)
    const closing = service.close()
    let closed = false
    void closing.then(() => { closed = true })
    try {
      expect(service.close()).toBe(closing)
      await vi.advanceTimersByTimeAsync(100)
      expect(closed).toBe(false)
    } finally {
      save.resolve()
      await closing
    }
    expect(closed).toBe(true)
  })

  it('returns the same close promise to a cancelling-state observer before stopping the child', async () => {
    const { service, child } = setup()
    let observed: Promise<void> | undefined
    service.onState((state) => {
      if (state.phase === 'cancelling') observed = service.close()
    })
    service.signIn()
    const closing = service.close()
    try {
      expect(observed).toBe(closing)
      expect(service.close()).toBe(closing)
      child.emit('close', 1)
      await closing
      expect(service.busy).toBe(false)
    } finally {
      child.emit('close', 1)
      await closing
    }
  })

  it('joins every admitted listener and preserves notification failure tolerance', async () => {
    const { service, child } = setup()
    const first = deferred()
    const second = deferred()
    service.onCompleted(() => first.promise)
    service.onCompleted(() => { throw new Error('synchronous notification failed') })
    service.onCompleted(() => second.promise)
    service.signIn()
    child.emit('close', 0)
    const closing = service.close()
    let closed = false
    void closing.then(() => { closed = true })
    try {
      first.reject(new Error('save failed'))
      await first.promise.catch(() => {})
      await Promise.resolve()
      expect(closed).toBe(false)
      second.resolve()
      await closing
      expect(service.state().phase).toBe('signed-in')
    } finally {
      first.resolve()
      second.resolve()
      await closing
    }
  })
})
