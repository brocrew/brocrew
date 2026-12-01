import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { harness, FakeBrowser } from './fakes.js'
import { createSharedProfileStore } from '../src/profiles/sharedStore.js'
import { createChromeBrowser } from '../src/index.js'
import { silentLogger } from '../src/logger.js'

const made: ReturnType<typeof harness>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const h of made.splice(0)) {
    for (const profile of h.deps.store.list()) await h.deps.browser.close(profile.name)
    for (const dir of [h.home, path.dirname(h.downloads), h.uploadRoot])
      fs.rmSync(dir, { recursive: true, force: true })
  }
})
function fixture(facade = false) {
  const h = harness()
  made.push(h)
  h.profile('fern', { enabled: true, allowSettings: true })
  h.profile('birch')
  if (facade) {
    const shared = path.join(h.home, 'shared')
    fs.mkdirSync(shared)
    h.deps.store = createSharedProfileStore({
      home: h.home,
      shared,
      workspaceId: 'fixture',
      workspaceLabel: 'Fictional',
      chromeState: () => 'ended',
    })
    h.deps.browser = new FakeBrowser(h.deps.store.dirOf)
  }
  const store = h.deps.store
  const name = store.list().find((p) => store.dirOf(p.name) === h.store.dirOf('fern'))!.name
  const other = store.list().find((p) => p.name !== name)!.name
  const folder = store.dirOf(name)
  fs.writeFileSync(path.join(folder, 'Cookies'), 'fictional cookies')
  fs.writeFileSync(path.join(folder, 'Login Data'), 'fictional login')
  const launch = vi.fn(async () => {
    throw new Error('unexpected browser launch')
  })
  const browser = createChromeBrowser(store, silentLogger, undefined, {
    downloadsRoot: h.downloads,
    lockHeld: async () => false,
    launchContext: launch,
  })
  const partialRemove = () => {
    const fault = vi.spyOn(fs, 'rmSync').mockImplementationOnce(() => {
      fs.unlinkSync(path.join(folder, 'Cookies'))
      throw new Error('fictional busy file')
    })
    try {
      expect(() => store.remove(name)).toThrow('fictional busy file')
    } finally {
      fault.mockRestore()
    }
    expect(store.get(name)).toMatchObject({ enabled: true, deleting: true })
    expect(fs.readFileSync(path.join(folder, 'Login Data'), 'utf8')).toBe('fictional login')
  }
  return { h, store, name, other, folder, browser, launch, partialRemove }
}

it('uses a profile with settings not allowed, and refuses one that is off', async () => {
  const { h, store, name } = fixture()
  store.setFlags(name, { allowSettings: false })
  expect((await h.call('get_settings', { profile: name })).json).toHaveProperty('settings')
  store.setFlags(name, { enabled: false })
  const off = /is off here/
  expect(await h.callError('get_settings', { profile: name })).toMatch(off)
  expect(await h.callError('open_tab', { profile: name, url: 'about:blank' })).toMatch(off)
  expect(h.browser.launches).toEqual([])
  expect(store.get(name)).toMatchObject({ enabled: false, allowSettings: false })
})

it('a profile off for one workspace stays out of reach there and usable in the other', async () => {
  const h = harness()
  made.push(h)
  const shared = path.join(h.home, 'shared')
  fs.mkdirSync(shared)
  const open = (workspaceId: string) =>
    createSharedProfileStore({
      home: h.home,
      shared,
      workspaceId,
      workspaceLabel: workspaceId,
      chromeState: () => 'ended',
    })
  const [a, b] = [open('crew-a'), open('crew-b')]
  a.create('fern', 'panel')
  b.setFlags('fern', { enabled: true })
  h.deps.store = a
  const browserA = (h.deps.browser = new FakeBrowser(a.dirOf))
  const { tabId } = (await h.call('open_tab', { profile: 'fern', url: 'about:blank' })).json as {
    tabId: string
  }
  a.setFlags('fern', { enabled: false })
  const off = /is off here/
  for (const [tool, args] of [
    ['open_tab', { profile: 'fern', url: 'about:blank' }],
    ['get_settings', { profile: 'fern' }],
    ['list_extensions', { profile: 'fern' }],
    ['list_tabs', { profile: 'fern' }],
    ['download_url', { profile: 'fern', url: 'https://fictional.invalid/a.pdf' }],
    ['navigate', { tabId, url: 'about:blank' }],
    ['snapshot', { tabId }],
    ['evaluate', { tabId, expression: 'document.title' }],
    ['show_tab', { tabId }],
  ] as const)
    expect(await h.callError(tool, args)).toMatch(off)
  expect((await h.call('list_tabs')).json).toEqual([])
  expect(browserA.launches).toHaveLength(1)
  h.deps.store = b
  h.deps.browser = new FakeBrowser(b.dirOf)
  expect((await h.call('open_tab', { profile: 'fern', url: 'about:blank' })).json).toHaveProperty(
    'tabId',
  )
})

it('releases the profile queue when a window request cancels its lock-owner query', async () => {
  const f = fixture()
  const entered = Promise.withResolvers<void>()
  const request = new AbortController()
  const browser = createChromeBrowser(f.store, silentLogger, undefined, {
    downloadsRoot: f.h.downloads,
    lockHeld: (_dir, signal) =>
      signal
        ? new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            entered.resolve()
          })
        : Promise.resolve(false),
    launchContext: f.launch,
  })
  const opening = browser.exclusive(f.name, () => browser.ensure(f.name, request.signal))
  await entered.promise
  const next = browser.exclusive(f.name, () => browser.ensure(f.name))
  request.abort(new Error('cancelled'))
  await expect(opening).rejects.toThrow('cancelled')
  await expect(next).rejects.toThrow('unexpected browser launch')
  expect(f.launch).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'blocks partial local deletion and permits cleanup retry (facade %s)',
  async (facade) => {
    const f = fixture(facade)
    const identity = f.store.shared?.identity(f.name)
    f.partialRemove()
    if (f.store.shared) {
      expect(() => f.store.shared!.identity(f.name)).toThrow(/delet/i)
      expect(f.store.shared.admission(f.name).identity).toBe(identity)
    }
    await expect(f.h.call('get_settings', { profile: f.name })).rejects.toThrow()
    await expect(f.browser.ensure(f.name)).rejects.toThrow(/exist|delet/i)
    const action = vi.fn(async () => {})
    await expect(f.browser.operate(f.name, action)).rejects.toThrow()
    expect(action).not.toHaveBeenCalled()
    expect(f.launch).not.toHaveBeenCalled()
    const info = vi.fn()
    f.h.deps.logger = { info }
    expect((await f.h.call('delete_browser_profile', { profile: f.name })).json).toEqual({
      deleted: f.name,
    })
    expect(info).toHaveBeenCalledWith('admin action', expect.objectContaining({ temporary: false }))
    expect(f.store.get(f.name)).toBeUndefined()
    expect(fs.existsSync(f.folder)).toBe(false)
    expect(f.store.get(f.other)).toBeDefined()
    await f.browser.closeAll()
  },
)

it.each([false, true])(
  'rechecks deletion after the launch lock await (facade %s)',
  async (facade) => {
    const f = fixture(facade)
    let enter!: () => void, release!: (locked: boolean) => void
    const entered = new Promise<void>((r) => {
      enter = r
    })
    const lock = new Promise<boolean>((r) => {
      release = r
    })
    const browser = createChromeBrowser(f.store, silentLogger, undefined, {
      downloadsRoot: f.h.downloads,
      lockHeld: () => {
        enter()
        return lock
      },
      launchContext: f.launch,
    })
    const opening = browser.ensure(f.name)
    await entered
    f.partialRemove()
    release(false)
    await expect(opening).rejects.toThrow(/exist|delet/i)
    expect(f.launch).not.toHaveBeenCalled()
    await browser.closeAll()
  },
)

it.each([false, true])(
  'does not return work completed after partial deletion (facade %s)',
  async (facade) => {
    const f = fixture(facade)
    await expect(
      f.browser.operate(f.name, async () => {
        f.partialRemove()
        return 'stale result'
      }),
    ).rejects.toThrow()
    await f.browser.closeAll()
  },
)

it('does not reuse a local facade alias for a recreated same-name folder', async () => {
  const f = fixture(true)
  const admitted = f.store.shared!.identity(f.name)
  f.store.remove(f.name)
  f.h.store.create('fern', 'panel')
  expect(f.store.get(f.name)).toBeUndefined()
  expect(() => f.store.shared!.identity(f.name)).toThrow()
  const replacement = f.store.list().find((p) => f.store.dirOf(p.name) === f.folder)!
  expect(replacement.name).not.toBe(f.name)
  expect(f.store.shared!.identity(replacement.name)).not.toBe(admitted)
  await expect(f.browser.ensure(f.name)).rejects.toThrow()
  expect(f.launch).not.toHaveBeenCalled()
  await f.browser.closeAll()
})
