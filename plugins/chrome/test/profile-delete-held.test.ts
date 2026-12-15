import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { harness } from './fakes.js'
import { personProfile } from './person-profile-fixture.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

/** The folder is held for the first removal only, as a scanner's brief hold on Windows is. */
function heldOnce(directory: string) {
  const real = fs.rmSync
  let held = true
  return vi.spyOn(fs, 'rmSync').mockImplementation((path, options) => {
    if (path === directory && held) {
      held = false
      throw Object.assign(new Error('fictional busy file'), { code: 'EBUSY' })
    }
    real(path, options)
  })
}

it('a briefly held profile folder is deleted on the same press, without blocking the server', async () => {
  const f = await personProfile(cleanup)
  heldOnce(f.directory)
  const blocking = vi.spyOn(Atomics, 'wait')

  const response = await fetch(f.url + '/v1/profiles/fern/delete', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + f.adminToken, 'content-type': 'application/json' },
    body: JSON.stringify({ confirm: 'fern' }),
  })

  expect(response.status).toBe(200)
  expect(fs.existsSync(f.directory)).toBe(false)
  expect(f.store.get('fern')).toBeUndefined()
  expect(blocking).not.toHaveBeenCalled()
})

it('the agent delete tool waits out a brief hold too', async () => {
  const f = harness()
  cleanup.push(() => {
    for (const directory of [f.home, dirname(f.downloads), f.uploadRoot])
      fs.rmSync(directory, { recursive: true, force: true })
  })
  f.profile('fern')
  const directory = f.store.dirOf('fern')
  fs.writeFileSync(join(directory, 'Cookies'), 'fictional cookies')
  heldOnce(directory)

  expect((await f.call('delete_browser_profile', { profile: 'fern' })).json).toEqual({
    deleted: 'fern',
  })
  expect(fs.existsSync(directory)).toBe(false)
})

it('a hold longer than the retries fails as it did before: same error, profile kept and reserved', async () => {
  const started = performance.now()
  const mark = (phase: string) => console.info('HELD phase=' + phase + ' ms=' + (performance.now() - started).toFixed(2))
  mark('start')
  const f = await personProfile(cleanup)
  f.store.setFlags('fern', { enabled: true })
  fs.writeFileSync(join(f.directory, 'Login Data'), 'fictional sign-in')
  mark('fixture-ready')
  const real = fs.rmSync
  let attempts = 0
  vi.spyOn(fs, 'rmSync').mockImplementation((path, options) => {
    if (path !== f.directory) return real(path, options)
    attempts += 1
    mark('remove-' + attempts)
    throw Object.assign(new Error('fictional busy file'), { code: 'EBUSY' })
  })

  const response = await fetch(f.url + '/v1/profiles/fern/delete', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + f.adminToken, 'content-type': 'application/json' },
    body: JSON.stringify({ confirm: 'fern' }),
  })
  mark('response-' + response.status)

  expect({ status: response.status, body: await response.json() }).toEqual({
    status: 409,
    body: { error: 'The request could not be completed.' },
  })
  // The first try and each retry, then it gives up.
  expect(attempts).toBe(10)
  expect(f.store.get('fern')).toMatchObject({ enabled: false, deleting: true })
  expect(fs.readFileSync(join(f.directory, 'Login Data'), 'utf8')).toBe('fictional sign-in')
  expect(() => f.store.create('fern', 'panel')).toThrow('already exists')
  mark('assertions-done')
})
