import { describe, expect, it, vi } from 'vitest'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { createDatabaseCompletionOrder } from '../src/main/database/frontend/completion-order'

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
function setup() {
  const cuts = deferred()
  const open = deferred()
  const usage = deferred()
  const prior = deferred()
  const started = deferred()
  const order: string[] = []
  const completions = createDatabaseCompletionOrder()
  const admitted = completions.accept(
    () => prior.promise,
    () => {
      order.push('prior effects')
      return undefined
    },
  )
  const recordCuts = vi.fn(() => {
    order.push('cuts')
    started.resolve()
    return cuts.promise
  })
  const recordOpen = vi.fn(() => {
    order.push('open')
    return open.promise
  })
  const host = Object.assign(Object.create(RuntimeHost.prototype), {
    deps: {
      databaseCompletions: completions,
    },
    slots: new Map([
      [
        'first',
        {
          session: {
            id: 'first',
            provider: 'claude',
            profileId: 'fern',
            handle: { status: () => 'working' },
            stopStillAsked: null,
            aPersonsWordsOpenedIt: true,
            closing: null,
            finalizing: null,
          },
        },
      ],
    ]),
    identityKnown: new WeakMap(),
    now: () => 1,
    keepTheTurnsTheQuitCuts: recordCuts,
    recordWhatTheQuitClosed: recordOpen,
    keepTheUsage: vi.fn(() => {
      order.push('usage')
      return usage.promise
    }),
    launches: {
      closeAdmission: vi.fn(() => {
        order.push('provider closed')
      }),
    },
  }) as RuntimeHost
  return { host, cuts, open, usage, order, prior, admitted, started, recordCuts, recordOpen }
}

describe('quit joins the already admitted final writes', () => {
  // The real completion order defers native callbacks until prior ACK/effects settle (b20).
  it('admits the final cut and closes provider admission before yielding, then joins all three writes', async () => {
    const f = setup()
    const quit = f.host.recordOpenForQuit()
    expect(f.order).toEqual(['provider closed'])
    expect(f.host.recordOpenForQuit()).toBe(quit)
    let done = false
    void quit.then(() => {
      done = true
    })
    try {
      f.prior.resolve()
      await f.admitted
      await f.started.promise
      expect(f.order).toEqual(['provider closed', 'prior effects', 'cuts', 'open', 'usage'])
      expect(f.recordCuts).toHaveBeenCalledWith([
        {
          conversation: 'first',
          provider: 'claude',
          profile: 'fern',
          expected: null,
          aPersonStartedIt: true,
          at: 1,
        },
      ])
      expect(f.recordOpen).toHaveBeenCalledWith(['first'], 1)
      f.cuts.resolve()
      f.open.resolve()
      await Promise.resolve()
      expect(done).toBe(false)
    } finally {
      f.prior.resolve()
      f.cuts.resolve()
      f.open.resolve()
      f.usage.resolve()
      await quit
    }
    expect(done).toBe(true)
    expect(f.order).toHaveLength(5)
  })

  it('joins a reentrant recording callback to the same existing obligation', async () => {
    const f = setup()
    let reentrant: Promise<void> | undefined
    Object.assign(f.host, {
      keepTheUsage: () => {
        reentrant = f.host.recordOpenForQuit()
        return f.usage.promise
      },
    })
    const quit = f.host.recordOpenForQuit()
    try {
      f.prior.resolve()
      await f.admitted
      await f.started.promise
      expect(quit).toBeInstanceOf(Promise)
      expect(reentrant).toBe(quit)
    } finally {
      f.prior.resolve()
      f.cuts.resolve()
      f.open.resolve()
      f.usage.resolve()
      await quit
    }
  })

  it('keeps the failed obligation for repeats without retrying an accepted write', async () => {
    const f = setup()
    const quit = f.host.recordOpenForQuit()
    let done = false
    const result = quit.catch((error: unknown) => {
      done = true
      return error
    })
    f.prior.resolve()
    await f.admitted
    await f.started.promise
    f.usage.reject(new Error('usage failed'))
    await Promise.resolve()
    await Promise.resolve()
    expect(done).toBe(false)
    f.cuts.resolve()
    f.open.resolve()
    expect(await result).toEqual(new Error('usage failed'))
    expect(f.host.recordOpenForQuit()).toBe(quit)
    expect(f.order).toHaveLength(5)
  })
})
