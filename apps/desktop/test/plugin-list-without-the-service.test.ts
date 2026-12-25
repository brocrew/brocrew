import { expect, it } from 'vitest'
import { repoListFor } from './plugin-repo-list-fixtures'
import { setup } from './plugin-production-fixtures'

it.skipIf(process.platform === 'win32')(
  'keeps every plugin in the list when the plugin service cannot start',
  async () => {
    const ids = ['fictional-cedar', 'fictional-fern', 'fictional-maple', 'fictional-oak']
    const f = await setup()
    const entry = repoListFor(f.pkg.release).entries[0]!
    const list = (format: number, some: readonly string[]) => ({
      format,
      entries: some.map((id) => ({ ...entry, id, name: id })),
    })
    // An older address still answers, with a shorter list, for app versions up to 0.1.6.
    f.fetch.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith('catalogue-v2.json') ? list(2, ids) : list(1, ids.slice(0, 2)),
      ),
    )
    f.supervisor.ready.mockResolvedValue(false)
    f.controller.start(f.options)
    await f.controller.ready!()
    expect(await f.controller.catalogue()).toEqual(
      ids.map((id) =>
        expect.objectContaining({ id, state: 'Unavailable', unavailableReason: 'service-start' }),
      ),
    )
  },
)
