import { afterEach, expect, it, vi } from 'vitest'
import { FakePage } from './fakes.js'
import { personProfile } from './person-profile-fixture.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function openWith(
  goto: (this: FakePage, url: string, options?: { waitUntil?: string }) => Promise<unknown>,
) {
  const f = await personProfile(cleanup)
  const apply = async (payload: unknown) => {
    const response = await fetch(f.url + '/v1/configuration', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + f.adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ payload, configRevision: 0 }),
    })
    return { status: response.status, body: await response.json() }
  }
  await apply({ action: 'create-profile', profile: 'cedar' })
  await apply({ action: 'set-enabled', profile: 'cedar', enabled: true })
  vi.spyOn(FakePage.prototype, 'goto').mockImplementation(goto)
  return apply({ action: 'open-window', profile: 'cedar' })
}
it('fails Open when Chrome closes the new window while its first page loads', async () => {
  const reply = await openWith(async function () {
    await this.close()
    throw new Error('page.goto: Target page, context or browser has been closed')
  })
  expect(reply).toEqual({
    status: 500,
    body: { error: 'page.goto: Target page, context or browser has been closed' },
  })
})
it('still reports Open when only the first page fails to load', async () => {
  const reply = await openWith(() => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')))
  expect(reply).toEqual({ status: 200, body: { applied: true } })
})
it('reports Open once the first page starts arriving, without waiting for it to load', async () => {
  const reply = await openWith((_url, options) =>
    options?.waitUntil === 'commit' ? Promise.resolve(null) : new Promise(() => {}),
  )
  expect(reply).toEqual({ status: 200, body: { applied: true } })
})
