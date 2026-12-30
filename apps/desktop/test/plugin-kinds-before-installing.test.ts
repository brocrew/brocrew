import { expect, it, vi } from 'vitest'
import { deferred } from './plugin-lifecycle-fixtures'
import { manifestFor, packageFixture } from './plugin-package-fixtures'
import { settingsCall, setup } from './plugin-production-fixtures'

it('the page never waits for what a plugin says it is for, and shows it once it is there', async () => {
  const manifest = manifestFor()
  Object.assign(manifest, {
    format: 2,
    authors: ['fictional'],
    executor: { kind: 'node', entry: manifest.server!.entry },
    hooks: [{ id: 'read-aloud', kind: 'speech.speak', api: 1, optional: true, inputs: [] }],
  })
  manifest.ui!.texts.push({ id: 'read-aloud-note', text: 'A fictional sentence.' })
  const f = await setup(packageFixture({ manifest }))
  const beside = deferred<Response>()
  vi.stubGlobal('fetch', (url: URL) =>
    url.pathname.endsWith('/fictional.json') ? beside.promise : f.fetch(url),
  )
  f.controller.start(f.options)
  const page = settingsCall(f.controller)
  const cards = async (kind: 'list' | 'status') =>
    ((await page({ kind })) as { cards: object[] }).cards
  expect(await cards('list')).toMatchObject([{ installed: false, state: 'Available' }])
  expect((await cards('status'))[0]).not.toHaveProperty('kinds')

  beside.resolve(new Response(Buffer.from(JSON.stringify(manifest))))
  await vi.waitFor(async () =>
    expect(await cards('status')).toMatchObject([
      { installed: false, state: 'Available', kinds: ['Read aloud'] },
    ]),
  )
})
