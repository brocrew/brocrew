import { afterEach, expect, it, vi } from 'vitest'
import { withSite } from '../src/blockedSites.js'
import { personProfile } from './person-profile-fixture.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function boot() {
  const f = await personProfile(cleanup)
  const request = async (path: string, body?: unknown) => {
    const response = await fetch(f.url + '/v1' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + f.adminToken, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }
  return {
    ...f,
    request,
    apply: (payload: unknown) => request('/configuration', { payload, configRevision: 0 }),
  }
}
it('serves the package snapshot and applies profile commands through the same stored profiles', async () => {
  const f = await boot()
  const apply = async (action: string, fields = {}) =>
    expect(await f.apply({ action, profile: 'cedar', ...fields })).toEqual({
      status: 200,
      body: { applied: true },
    })
  await apply('create-profile')
  await apply('set-enabled', { enabled: true })
  await apply('set-flags', { allowSync: true, allowSettings: true })
  await apply('rename-profile', { newName: 'Cedar account' })
  await apply('set-description', { description: 'Work account' })
  await apply('helper-on')
  await apply('open-window')
  expect(f.browser.helperTurnedOn).toContain('cedar')
  expect(await f.request('/configuration')).toMatchObject({
    status: 200,
    body: {
      profiles: expect.arrayContaining([
        expect.objectContaining({
          name: 'cedar',
          displayName: 'Cedar account',
          enabled: true,
          allowSync: true,
          allowSettings: true,
          description: 'Work account',
          open: true,
        }),
      ]),
      tabs: expect.any(Array),
    },
  })
  await apply('set-enabled', { enabled: false })
  await apply('delete-profile', { confirm: 'cedar' })
  expect(f.store.get('cedar')).toBeUndefined()
})
it('keeps preceding-app routes and their status codes usable', async () => {
  const f = await boot()
  expect((await f.request('/profiles', { name: 'cedar' })).status).toBe(201)
  expect((await f.request('/profiles/cedar/open', {})).status).toBe(202)
  expect((await f.request('/tabs')).body).toHaveProperty('tabs')
  expect((await f.request('/profiles')).body).toMatchObject({
    profiles: expect.arrayContaining([expect.objectContaining({ name: 'cedar', open: true })]),
  })
})
it('validates package commands and preserves domain failure replies', async () => {
  const f = await boot()
  expect((await f.apply({ action: 'unknown', profile: 'fern' })).status).toBe(400)
  expect((await f.apply({ action: 'create-profile', profile: '../cedar' })).status).toBe(400)
  expect(
    (await f.apply({ action: 'delete-profile', profile: 'fern', confirm: 'cedar' })).status,
  ).toBe(400)
  expect((await f.apply({ action: 'helper-on', profile: 'absent' })).status).toBe(404)
  expect((await f.request('/configuration', { payload: {}, configRevision: -1 })).status).toBe(400)
  expect(f.store.get('fern')).toBeDefined()
})
it('waits for application and reports a real error after a partial change without replay', async () => {
  const f = await boot()
  f.store.setFlags('fern', { enabled: true })
  let release!: () => void
  const work = new Promise<void>((resolve) => {
    release = resolve
  })
  const helper = vi.spyOn(f.browser, 'turnHelperOn').mockReturnValue(work)
  let settled = false
  const pending = f.apply({ action: 'helper-on', profile: 'fern' }).then((reply) => {
    settled = true
    return reply
  })
  try {
    await vi.waitFor(() => expect(helper).toHaveBeenCalledOnce())
    expect(settled).toBe(false)
  } finally {
    release()
  }
  expect(await pending).toEqual({ status: 200, body: { applied: true } })
  const close = vi
    .spyOn(f.browser, 'close')
    .mockRejectedValueOnce(new Error('browser close failed'))
  expect(await f.apply({ action: 'set-enabled', profile: 'fern', enabled: false })).toEqual({
    status: 500,
    body: { error: 'browser close failed' },
  })
  expect(close).toHaveBeenCalledOnce()
  expect((await f.request('/configuration')).body).toMatchObject({
    profiles: expect.arrayContaining([expect.objectContaining({ name: 'fern', enabled: false })]),
  })
})

it('opens temporary profiles and applies their supported flags and helper while disabled', async () => {
  const f = await boot()
  f.store.create('scratch', 'agent', { temporary: true })
  f.store.setFlags('scratch', { enabled: false })
  expect(
    (
      await f.request('/profiles/scratch/flags', {
        allowExtensions: true,
        allowSettings: true,
        allowSync: true,
      })
    ).status,
  ).toBe(200)
  expect(f.store.get('scratch')).toMatchObject({
    enabled: false,
    temporary: true,
    allowExtensions: true,
    allowSettings: true,
    allowSync: true,
  })
  expect((await f.request('/profiles/scratch/helper', {})).status).toBe(200)
  expect(f.browser.helperTurnedOn).toContain('scratch')
  expect((await f.request('/profiles/scratch/open', {})).status).toBe(202)
  expect(f.browser.launches.at(-1)).toEqual({ profile: 'scratch' })
  expect((await f.request('/profiles/scratch/flags', { allowSync: 'yes' })).status).toBe(400)
})
it('blocks a site the person types and shows it as a person reads it', async () => {
  const f = await boot()
  let sites: string[] = []
  f.store.blockedSites = () => sites
  f.store.setBlockedSite = (site, blocked) => (sites = withSite(sites, site, blocked))
  const list = async () => (await f.request('/configuration')).body.blockedSites
  const applied = { status: 200, body: { applied: true } }
  expect(await list()).toEqual([])
  expect(
    await f.apply({ action: 'block-site', site: ' https://www.Müller.example/some/page ' }),
  ).toEqual(applied)
  expect(await f.apply({ action: 'block-site', site: 'blocked.example' })).toEqual(applied)
  expect(await list()).toEqual(['müller.example', 'blocked.example'])
  expect(f.store.blockedSites()).toEqual(['xn--mller-kva.example', 'blocked.example'])
  expect(await f.apply({ action: 'unblock-site', site: 'müller.example' })).toEqual(applied)
  expect(await list()).toEqual(['blocked.example'])
  for (const site of ['my mail', '', 'example', 7])
    expect(await f.apply({ action: 'block-site', site })).toEqual({
      status: 400,
      body: { error: 'Enter a site, such as example.com.' },
    })
})
