import { describe, expect, it, vi } from 'vitest'
import { RuntimeHost } from '../src/main/runtime/runtime-host'

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function setup() {
  const cuts = deferred()
  const open = deferred()
  const usage = deferred()
  const order: string[] = []
  const host = Object.assign(Object.create(RuntimeHost.prototype), {
    deps: {
      turnsTheAppCut: { recordQuit: vi.fn(() => { order.push('cuts'); return cuts.promise }) },
      workspace: { recordQuitOpen: vi.fn(() => { order.push('open'); return open.promise }) },
    },
    slots: new Map([['first', { session: {
      id: 'first', provider: 'claude', profileId: 'fern', handle: { status: () => 'working' },
      stopStillAsked: null, aPersonsWordsOpenedIt: true, closing: null, finalizing: null,
    } }]]),
    identityKnown: new WeakMap(), now: () => 1,
    keepTheUsage: vi.fn(() => { order.push('usage'); return usage.promise }),
    launches: { closeAdmission: vi.fn(() => { order.push('provider closed') }) },
  }) as RuntimeHost
  return { host, cuts, open, usage, order }
}

describe('quit joins the already admitted final writes', () => {
  it('admits cuts/open/usage and closes provider admission before yielding, then joins all three', async () => {
    const f = setup()
    const quit = f.host.recordOpenForQuit()
    expect(f.order).toEqual(['cuts', 'open', 'usage', 'provider closed'])
    expect(f.host.recordOpenForQuit()).toBe(quit)
    let done = false
    void quit.then(() => { done = true })
    try {
      f.cuts.resolve()
      f.open.resolve()
      await Promise.resolve()
      expect(done).toBe(false)
    } finally {
      f.cuts.resolve(); f.open.resolve(); f.usage.resolve()
      await quit
    }
    expect(done).toBe(true)
    expect(f.order).toHaveLength(4)
  })

  it('joins a reentrant recording callback to the same existing obligation', async () => {
    const f = setup()
    let reentrant: Promise<void> | undefined
    Object.assign(f.host, { keepTheUsage: () => {
      reentrant = f.host.recordOpenForQuit()
      return f.usage.promise
    } })
    const quit = f.host.recordOpenForQuit()
    try { expect(reentrant).toBe(quit) }
    finally { f.cuts.resolve(); f.open.resolve(); f.usage.resolve(); await quit }
  })

  it('keeps the failed obligation for repeats without retrying an accepted write', async () => {
    const f = setup()
    const quit = f.host.recordOpenForQuit()
    let done = false
    const result = quit.catch((error: unknown) => { done = true; return error })
    f.usage.reject(new Error('usage failed'))
    await Promise.resolve()
    await Promise.resolve()
    expect(done).toBe(false)
    f.cuts.resolve(); f.open.resolve()
    expect(await result).toEqual(new Error('usage failed'))
    expect(f.host.recordOpenForQuit()).toBe(quit)
    expect(f.order).toHaveLength(4)
  })
})
