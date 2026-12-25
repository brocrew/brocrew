import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as committed from '../src/main/plugins/state/observe-committed'
import { repoListFor } from './plugin-repo-list-fixtures'
// First the fixtures: their stand-ins for the launcher and the connection must be in place.
import { seams, setup } from './plugin-production-fixtures'
import { productionPluginController } from '../src/main/plugins/production'

describe.skipIf(process.platform === 'win32')('a start without a network', () => {
  /** One start with a network, which saves the list; then the network is gone. */
  async function offlineAfterOneStart(installed: string[]) {
    const f = await setup()
    const entry = repoListFor(f.pkg.release, 'Fictional Bakery').entries[0]!
    const list = (format: number) => ({
      format,
      entries: [entry, { ...entry, id: 'fictional-fern', name: 'Fictional Fern' }],
    })
    f.fetch.mockImplementation(async () => Response.json(list(2)))
    f.peer.catalogue.mockResolvedValue(
      list(2).entries.map(({ id, name }) => ({
        id,
        name,
        installed: installed.includes(id),
        state: installed.includes(id) ? 'Running' : 'Available',
      })),
    )
    f.controller.start(f.options)
    await f.controller.ready!()
    await f.controller.close()
    f.supervisor.start.mockClear()
    f.fetch.mockClear()
    f.fetch.mockRejectedValue(new TypeError('fetch failed'))
    f.peer.catalogue.mockImplementation(async () =>
      installed.map((id) => ({ id, name: 'Fictional Bakery', installed: true, state: 'Running' })),
    )
    await mkdir(join(f.options.root, 'state'), { recursive: true, mode: 0o700 })
    vi.spyOn(committed, 'observeInstallations').mockResolvedValue({ installed, pending: null })
    const again = productionPluginController()
    return { ...f, again, list }
  }
  const planOf = () =>
    (seams.launch.mock.calls.at(-1)![0] as { lifecycle: { names: object; catalogue: string } })
      .lifecycle

  it('runs what is installed, offers nothing, and does not blame the version of BroCrew', async () => {
    const f = await offlineAfterOneStart(['fictional-bakery'])
    // Versions up to 0.2.89 saved a shorter list as well; it must not be taken for the last one.
    // Nor may a list from a newer version, or one that a stop left half saved, end the search.
    const later = new Date(Date.now() + 60_000)
    const others = { ['0'.repeat(64)]: f.list(1), ['1'.repeat(64)]: f.list(3), '.stage-cut': null }
    for (const [name, list] of Object.entries(others)) {
      const folder = join(f.options.root, 'repo-lists', name)
      await mkdir(folder)
      if (list !== null) await writeFile(join(folder, 'catalogue.json'), JSON.stringify(list))
      await utimes(folder, later, later)
    }
    try {
      f.again.start(f.options)
      await f.again.ready!()
      expect(f.supervisor.start).toHaveBeenCalledOnce()
      expect(planOf().names).toMatchObject({ 'fictional-bakery': 'Fictional Bakery' })
      const cards = await f.again.catalogue()
      expect(cards).toMatchObject([{ id: 'fictional-bakery', state: 'Running' }])
      expect(cards[0]).not.toHaveProperty('updatesUnavailable')
      await expect(f.again.install('fictional-fern')).rejects.toThrow()
      expect(f.peer.install).not.toHaveBeenCalled()
    } finally {
      await f.again.close()
    }
  })

  it('keeps what is installed in the list when the plugin service cannot start either', async () => {
    const f = await offlineAfterOneStart(['fictional-bakery'])
    f.supervisor.ready.mockResolvedValue(false)
    try {
      f.again.start(f.options)
      await f.again.ready!()
      expect(await f.again.catalogue()).toMatchObject([
        { id: 'fictional-bakery', name: 'Fictional Bakery', state: 'Unavailable' },
      ])
    } finally {
      await f.again.close()
    }
  })

  it('fetches the list by itself once the network is back', async () => {
    const f = await offlineAfterOneStart(['fictional-bakery'])
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      f.again.start(f.options)
      await f.again.ready!()
      f.fetch.mockClear()
      f.fetch.mockImplementation(async () => Response.json(f.list(2)))
      f.peer.catalogue.mockResolvedValue(
        f.list(2).entries.map(({ id, name }) => ({
          id,
          name,
          installed: id === 'fictional-bakery',
          state: id === 'fictional-bakery' ? 'Running' : 'Available',
        })),
      )
      for (let tick = 0; tick < 12; tick++) {
        await vi.advanceTimersByTimeAsync(5_000)
        await new Promise((done) => setTimeout(done, 5))
      }
      await vi.waitFor(() => expect(f.peer.refreshCatalogue).toHaveBeenCalledOnce())
      expect(f.fetch).toHaveBeenCalledOnce()
      expect((await f.again.catalogue()).map((card) => card.id)).toEqual([
        'fictional-bakery',
        'fictional-fern',
      ])
    } finally {
      vi.useRealTimers()
      await f.again.close()
    }
  })

  it('still says that the list is missing when nothing is installed', async () => {
    const f = await offlineAfterOneStart([])
    try {
      f.again.start(f.options)
      await f.again.ready!()
      expect(f.supervisor.start).not.toHaveBeenCalled()
      await expect(f.again.catalogue()).rejects.toMatchObject({ state: 'fetch-error' })
    } finally {
      await f.again.close()
    }
  })
})
