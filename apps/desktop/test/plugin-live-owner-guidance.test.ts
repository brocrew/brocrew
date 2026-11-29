import { setup, seams } from './plugin-production-fixtures'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginSupervisorError } from '../src/main/plugins/supervisor/protocol'

describe('bounded live-owner guidance with fake peers and monotonic time', () => {
  afterEach(() => vi.useRealTimers())
  function busy(epoch = randomUUID()) {
    return Object.assign(
      new PluginSupervisorError('busy', {
        diagnostic: { phase: 'accepting', stage: 'hello', probe: 'live', reason: 'unknown' },
      }),
      { ownerIdentity: epoch.replaceAll('-', '').repeat(2) },
    )
  }
  async function pending() {
    const f = await setup()
    f.supervisor.ready.mockResolvedValue(false)
    Object.assign(f.supervisor, { lastStartError: busy() })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    f.controller.start(f.options)
    await f.controller.ready!()
    const advance = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms)
      await f.controller.ready!()
    }
    return { ...f, advance }
  }
  it('keeps the early ramp generic, shows the conditional hint after two minutes, then clears on success', async () => {
    const f = await pending()
    for (const seconds of [1, 2, 4, 8, 16, 32]) await f.advance(seconds * 1000)
    expect(f.supervisor.start).toHaveBeenCalledTimes(7)
    expect(await f.controller.catalogue()).toMatchObject([{ unavailableReason: 'cleanup-pending' }])
    await f.advance(60_000)
    expect(await f.controller.catalogue()).toMatchObject([
      { unavailableReason: 'owner-window-open' },
    ])
    expect(seams.connect).not.toHaveBeenCalled()
    f.supervisor.ready.mockResolvedValue(true)
    await f.advance(60_000)
    expect(await f.controller.catalogue()).toMatchObject([{ state: 'Available' }])
    expect((await f.controller.catalogue())[0]?.unavailableReason).toBeUndefined()
  })
  it('never gives the close-window hint when the leftover heals at seventy seconds', async () => {
    const f = await pending()
    for (const seconds of [1, 2, 4, 8, 16, 32]) await f.advance(seconds * 1000)
    await f.advance(7000)
    f.supervisor.ready.mockResolvedValue(true)
    await f.advance(53_000)
    expect(await f.controller.catalogue()).toMatchObject([{ state: 'Available' }])
    expect((await f.controller.catalogue())[0]?.unavailableReason).toBeUndefined()
  })
  it('does not count six manual retries as the automatic ramp', async () => {
    const f = await pending()
    vi.spyOn(performance, 'now').mockReturnValue(120_000)
    for (let attempt = 0; attempt < 6; attempt++) await f.controller.retry!(f.pkg.release.id)
    expect(await f.controller.catalogue()).toMatchObject([{ unavailableReason: 'cleanup-pending' }])
  })
  it('requires the full 120000 milliseconds at a fresh reply after the automatic ramp', async () => {
    const f = await pending()
    for (const seconds of [1, 2, 4, 8, 16, 32]) await f.advance(seconds * 1000)
    const now = vi.spyOn(performance, 'now').mockReturnValue(119_999)
    expect(await f.controller.retry!(f.pkg.release.id)).toMatchObject([
      { unavailableReason: 'cleanup-pending' },
    ])
    now.mockReturnValue(120_000)
    expect(await f.controller.retry!(f.pkg.release.id)).toMatchObject([
      { unavailableReason: 'owner-window-open' },
    ])
  })
  it('requires a fresh correlated busy observation after two minutes, not just an elapsed timer', async () => {
    const f = await setup()
    f.controller.start(f.options)
    await f.controller.ready!()
    const lost = f.supervisor.start.mock.calls[0]![0].onLost
    const recover = vi.fn(async () => false)
    Object.assign(f.supervisor, { lastStartError: busy(), recover })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    lost()
    for (const seconds of [1, 2, 4, 8, 16, 32]) await vi.advanceTimersByTimeAsync(seconds * 1000)
    expect(recover).toHaveBeenCalledTimes(6)
    await vi.advanceTimersByTimeAsync(58_000)
    expect(await f.controller.catalogue()).toMatchObject([{ unavailableReason: 'cleanup-pending' }])
    await vi.advanceTimersByTimeAsync(2000)
    expect(await f.controller.catalogue()).toMatchObject([
      { unavailableReason: 'owner-window-open' },
    ])
    recover.mockRejectedValueOnce(new Error('fictional unknown observation'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await f.controller.catalogue()).toMatchObject([{ unavailableReason: 'cleanup-pending' }])
  })
  it.each(['epoch', 'no-answer', 'draining'] as const)(
    'resets the continuous history on %s and does not reuse elapsed time',
    async (change) => {
      const f = await pending()
      for (const seconds of [1, 2, 4, 8, 16, 32, 60]) await f.advance(seconds * 1000)
      expect(await f.controller.catalogue()).toMatchObject([
        { unavailableReason: 'owner-window-open' },
      ])
      const next = busy()
      if (change !== 'epoch')
        Object.assign(next, {
          diagnostic: {
            phase: change === 'draining' ? 'draining' : 'accepting',
            stage: 'hello',
            probe: change === 'no-answer' ? 'no-answer' : 'live',
            reason: 'unknown',
          },
        })
      Object.assign(f.supervisor, { lastStartError: next })
      await f.advance(60_000)
      expect(await f.controller.catalogue()).toMatchObject([
        { unavailableReason: 'cleanup-pending' },
      ])
    },
  )
})
