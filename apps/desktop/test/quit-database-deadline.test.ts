import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppLifetime } from '../src/main/app-lifetime'
import { deferred } from './helpers/quit-open-list-cases'

function quitting({ closeFails = false, holdDrain = false } = {}) {
  const drain = deferred()
  const close = deferred()
  const commands = deferred()
  const stopCommands = vi.fn(() => commands.promise)
  const closeDatabase = vi.fn(async () => {
    await close.promise
    if (closeFails) throw new Error('fictional close failure')
  })
  const exits: string[] = []
  const noWork = (): void => {}
  const lifetime = createAppLifetime({
    announceClosing: noWork,
    stopArchiveWork: noWork,
    closeAllSessions: async () => {},
    drainArchiveWork: () => (holdDrain ? drain.promise : Promise.resolve()),
    closeDatabase,
    stopCommands,
    log: noWork,
    now: () => 0,
    armLastResort: (ms) => exits.push(`arm:${String(ms)}`),
    exit: (code) => exits.push(`exit:${code}`),
    quit: () => exits.push('quit'),
  })
  return {
    lifetime,
    quit: () => lifetime.beforeQuit({ preventDefault: noWork }),
    exits,
    drain,
    close,
    closeDatabase,
    commands,
    stopCommands,
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('database close deadline', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => vi.useRealTimers())

  it('starts the existing forced exit clock on a single Quit when database close starts', async () => {
    const { lifetime, quit, drain, close, closeDatabase, commands, stopCommands, exits } = quitting(
      {
        holdDrain: true,
      },
    )
    quit()
    try {
      await settle()
      vi.advanceTimersByTime(30_000)
      expect(exits).toEqual([])
      expect(closeDatabase).not.toHaveBeenCalled()

      drain.resolve()
      await settle()
      expect(closeDatabase).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(29_999)
      expect(exits).toEqual([])
      vi.advanceTimersByTime(1)
      expect(exits).toEqual(['arm:2000', 'exit:1'])
      expect(stopCommands).not.toHaveBeenCalled()
    } finally {
      drain.resolve()
      close.resolve()
      commands.resolve()
      await lifetime.shuttingDown
    }
  })

  it.each([false, true])(
    'clears the close deadline after settlement (failed: %s)',
    async (closeFails) => {
      const { lifetime, quit, close, commands, stopCommands, exits } = quitting({ closeFails })
      quit()
      await settle()
      close.resolve()
      await settle()
      if (closeFails) await lifetime.shuttingDown
      vi.advanceTimersByTime(30_000)
      expect(exits).toEqual(closeFails ? ['arm:2000', 'quit'] : [])
      expect(stopCommands).toHaveBeenCalledTimes(closeFails ? 0 : 1)
      commands.resolve()
      await lifetime.shuttingDown
      expect(exits).toEqual(['arm:2000', 'quit'])
    },
  )

  it('keeps the earlier deadline when a second Quit arrives during close', async () => {
    const { lifetime, quit, close, commands, stopCommands, exits } = quitting()
    quit()
    await settle()
    vi.advanceTimersByTime(10_000)
    quit()
    close.resolve()
    await settle()
    expect(stopCommands).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(19_999)
    expect(exits).toEqual([])
    vi.advanceTimersByTime(1)
    expect(exits).toEqual(['arm:2000', 'exit:1'])
    commands.resolve()
    await lifetime.shuttingDown
  })

  it('starts no clock for update preparation until an actual Quit joins the close', async () => {
    const { lifetime, quit, close, closeDatabase, commands, exits } = quitting()
    const preparation = lifetime.prepareForQuit()
    await settle()
    expect(closeDatabase).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(30_000)
    expect(exits).toEqual([])

    quit()
    vi.advanceTimersByTime(30_000)
    expect(exits).toEqual(['arm:2000', 'exit:1'])
    close.resolve()
    commands.resolve()
    await preparation
    await lifetime.shuttingDown
  })
})
