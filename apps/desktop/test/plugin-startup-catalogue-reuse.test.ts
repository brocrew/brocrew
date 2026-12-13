import { captureLog } from './lib/log-file'
import { setup, seams } from './plugin-production-fixtures'
import { describe, expect, it, vi } from 'vitest'
import type { PluginCard } from '../src/shared/plugin-settings'
import { repoListFor } from './plugin-repo-list-fixtures'
import { PLUGIN_LIST_URL, PLUGIN_LIST_V2_URL } from '../src/main/plugins/catalogue/download'

describe.skipIf(process.platform === 'win32')('first Settings startup catalogue reuse', () => {
  async function modern() {
    const f = await setup()
    const v1 = repoListFor(f.pkg.release)
    const v2 = { ...v1, format: 2, entries: v1.entries.map((e) => ({ ...e, legacy: true })) }
    f.fetch.mockImplementation(async (url) => {
      expect([PLUGIN_LIST_URL, PLUGIN_LIST_V2_URL]).toContain(String(url))
      return new Response(JSON.stringify(String(url) === PLUGIN_LIST_URL ? v1 : v2))
    })
    Object.assign(f.peer, { mutationStatus: () => null })
    Object.assign(f.supervisor, { supports: (feature: string) => feature === 'contributions-v1' })
    f.supervisor.ready.mockImplementation(async () => {
      // Exercise the same app-owned new-owner fetch as the detached launcher.
      const launch = seams.launch.mock.calls.at(-1)![0] as {
        lifecycleForNewOwner(): Promise<unknown>
      }
      await launch.lifecycleForNewOwner()
      return true
    })
    f.peer.refreshCatalogue.mockImplementation(async () => {
      // The real owner refresh independently fetches v2 and v1 (bootstrap.ts).
      const { loadRepoPluginList } = await import('../src/main/plugins/catalogue/repo-list')
      for (const sourceVersion of [2, 1] as const)
        await loadRepoPluginList({ ...f.options, sourceVersion })
    })
    return f
  }
  it('does three fetches, not six, from startup through the first Settings list', async () => {
    const f = await modern()
    const captured = await captureLog()
    f.controller.start(f.options)
    await f.controller.ready!()
    expect(f.fetch).toHaveBeenCalledTimes(3)
    expect(await f.controller.catalogue(true)).toMatchObject([{ state: 'Available' }])
    expect(f.fetch).toHaveBeenCalledTimes(3)
    expect(f.peer.refreshCatalogue).not.toHaveBeenCalled()
    await vi.waitFor(async () =>
      expect(await captured.text()).toContain('controller-admission end'),
    )
    const log = await captured.text()
    await captured.close()
    for (const phase of [
      'catalogue start',
      'catalogue end',
      'catalogue-new-owner start',
      'catalogue-new-owner end',
      'controller-admission end',
    ])
      expect(log).toContain(phase)
  })
  it.each([30_000, 30_001, -1])(
    'refetches a startup catalogue at invalid age %s ms',
    async (age) => {
      const f = await modern()
      const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
      f.controller.start(f.options)
      await f.controller.ready!()
      clock.mockReturnValue(age)
      await f.controller.catalogue(true)
      expect(f.fetch).toHaveBeenCalledTimes(6)
      expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce()
    },
  )
  it('shares a concurrent first list and accepts freshness only below 30 seconds', async () => {
    const f = await modern()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    f.controller.start(f.options)
    await f.controller.ready!()
    clock.mockReturnValue(29_999)
    await Promise.all([f.controller.catalogue(true), f.controller.catalogue(true)])
    expect(f.fetch).toHaveBeenCalledTimes(3)
    expect(f.peer.catalogue).toHaveBeenCalledTimes(2) // Startup and one shared Settings read.
  })
  it('counts slow startup time against freshness instead of restarting the clock at admission', async () => {
    const f = await modern()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const cards = await f.peer.catalogue()
    f.peer.catalogue.mockImplementation(async () => {
      clock.mockReturnValue(30_000)
      return cards
    })
    f.controller.start(f.options)
    await f.controller.ready!()
    await f.controller.catalogue(true)
    expect(f.fetch).toHaveBeenCalledTimes(6)
  })
  it('refetches when the first owner read outlasts startup freshness', async () => {
    const f = await modern()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    f.controller.start(f.options)
    await f.controller.ready!()
    const cards = [
      {
        id: f.pkg.release.id,
        name: 'Fictional Bakery',
        installed: false,
        state: 'Available' as const,
      },
    ]
    f.peer.catalogue.mockImplementationOnce(async () => {
      clock.mockReturnValue(30_000)
      return cards
    })
    expect(await f.controller.catalogue(true)).toMatchObject([{ state: 'Available' }])
    expect(f.fetch).toHaveBeenCalledTimes(6)
    expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce()
  })
  it('does not reuse unverified startup bytes', async () => {
    const f = await modern()
    f.fetch.mockResolvedValueOnce(new Response('{}'))
    f.controller.start(f.options)
    await f.controller.ready!()
    expect(seams.connect).not.toHaveBeenCalled()
    expect(await f.controller.catalogue(true)).toMatchObject([{ state: 'Available' }])
    expect(f.fetch.mock.calls.length).toBeGreaterThan(1)
  })
  it.each(['source-mismatch', 'owner-incompatible', undefined])(
    'refetches when owner source status is %s',
    async (status) => {
      const f = await modern()
      Object.assign(f.peer, { mutationStatus: () => status })
      f.controller.start(f.options)
      await f.controller.ready!()
      await f.controller.catalogue(true)
      expect(f.fetch).toHaveBeenCalledTimes(6)
      expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce()
    },
  )
  it('forces source and owner refresh when the person chooses Try again before the first list', async () => {
    const f = await modern()
    f.controller.start(f.options)
    await f.controller.ready!()
    const before = f.fetch.mock.calls.length
    expect(await f.controller.retry!(f.pkg.release.id)).toMatchObject([{ state: 'Available' }])
    expect(f.fetch.mock.calls.length).toBeGreaterThan(before)
    expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce()
  })
  it('keeps an explicit later refresh unconditional, including Try again', async () => {
    const f = await modern()
    f.controller.start(f.options)
    await f.controller.ready!()
    await f.controller.catalogue(true)
    f.fetch.mockClear()
    await f.controller.catalogue(true)
    expect(f.fetch).toHaveBeenCalledTimes(3)
    expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce()
  })
  it('invalidates reuse after a failed correlated-owner read', async () => {
    const f = await modern()
    f.controller.start(f.options)
    await f.controller.ready!()
    expect(f.fetch).toHaveBeenCalledTimes(3)
    f.peer.catalogue.mockRejectedValueOnce(new Error('fictional read failure'))
    expect(await f.controller.catalogue()).toMatchObject([{ state: 'Unavailable' }])
    expect(await f.controller.catalogue(true)).toMatchObject([{ state: 'Available' }])
    expect(f.fetch).toHaveBeenCalledTimes(6)
    expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce()
  })
  it('waits for unfinished startup verification before first Settings result', async () => {
    const f = await modern()
    const cards = await f.peer.catalogue()
    f.peer.catalogue.mockClear()
    let release!: () => void
    const hold = new Promise<PluginCard[]>((resolve) => {
      release = () => resolve(cards)
    })
    f.peer.catalogue.mockImplementationOnce(() => hold)
    f.controller.start(f.options)
    let settled = false
    const list = f.controller.catalogue(true).finally(() => {
      settled = true
    })
    await vi.waitFor(() => expect(f.peer.catalogue).toHaveBeenCalledOnce())
    const before = settled
    release()
    expect(await list).toMatchObject([{ state: 'Available' }])
    expect(before).toBe(false)
    expect(f.fetch).toHaveBeenCalledTimes(3)
    expect(f.peer.refreshCatalogue).not.toHaveBeenCalled()
  })
  it('Try again refreshes successor instead of joining a held old-peer list', async () => {
    const f = await modern()
    f.controller.start(f.options)
    await f.controller.ready!()
    const cards = [
      {
        id: f.pkg.release.id,
        name: 'Fictional Bakery',
        installed: false,
        state: 'Available' as const,
      },
    ]
    let release!: () => void
    const hold = new Promise<PluginCard[]>((resolve) => {
      release = () => resolve(cards)
    })
    f.peer.catalogue.mockImplementationOnce(() => hold)
    const oldList = f.controller.catalogue(true)
    await vi.waitFor(() => expect(f.peer.catalogue).toHaveBeenCalledTimes(2))
    const successor = {
      ...f.peer,
      catalogue: vi.fn(async () => cards),
      close: vi.fn(async () => {}),
      refreshCatalogue: vi.fn(async () => {}),
      mutationStatus: () => null,
    }
    seams.connect.mockResolvedValueOnce(successor)
    const retry = f.controller.retry!(f.pkg.release.id)
    try {
      await vi.waitFor(() => expect(successor.catalogue).toHaveBeenCalled())
    } finally {
      release()
    }
    const [, retryResult] = await Promise.all([oldList, retry])
    expect(retryResult).toMatchObject([{ state: 'Available' }])
    expect(successor.refreshCatalogue).toHaveBeenCalledOnce()
  })

  it('refetches if correlated first-list read invalidates pre-read status', async () => {
    const f = await modern()
    let status: string | null = null
    Object.assign(f.peer, { mutationStatus: () => status })
    f.controller.start(f.options)
    await f.controller.ready!()
    const cards = [
      {
        id: f.pkg.release.id,
        name: 'Fictional Bakery',
        installed: false,
        state: 'Available' as const,
      },
    ]
    f.peer.catalogue.mockImplementationOnce(async () => {
      status = 'source-mismatch'
      return cards.map((c) => ({ ...c, mutationBlocked: 'source-mismatch' as const }))
    })
    const refresh = f.peer.refreshCatalogue.getMockImplementation()!
    f.peer.refreshCatalogue.mockImplementationOnce(async (...args) => {
      await refresh(...args)
      status = null
    })
    await f.controller.catalogue(true)
    expect(f.fetch).toHaveBeenCalledTimes(6)
    expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce()
    expect(status).toBe(null)
  })
  it.each(['fetch', 'owner'] as const)(
    'keeps mismatch blocked after %s refresh failure, without retry loops',
    async (failure) => {
      const f = await modern()
      let status: string | null = null
      Object.assign(f.peer, { mutationStatus: () => status })
      f.controller.start(f.options)
      await f.controller.ready!()
      f.peer.catalogue.mockImplementation(async () => {
        status = 'source-mismatch'
        return [
          {
            id: f.pkg.release.id,
            name: 'Fictional Bakery',
            installed: false,
            state: 'Available',
            mutationBlocked: 'source-mismatch',
          },
        ]
      })
      if (failure === 'fetch') f.fetch.mockRejectedValue(new Error('fictional offline refresh'))
      else f.peer.refreshCatalogue.mockRejectedValue(new Error('fictional refused refresh'))
      const result = await f.controller.catalogue(true)
      expect(result).toMatchObject([{ mutationBlocked: 'source-mismatch' }])
      expect(f.controller.refreshFailed!()).toBe(true)
      expect(f.fetch).toHaveBeenCalledTimes(4)
      expect(f.peer.refreshCatalogue).toHaveBeenCalledTimes(failure === 'fetch' ? 0 : 1)
      expect(f.peer.install).not.toHaveBeenCalled()
    },
  )
})
