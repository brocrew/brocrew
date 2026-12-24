import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.js'
import { sharedProfilesRelease, sharedProfilesReleased } from '../src/sharedProfilesRelease.js'
import { createChromeBrowser, createConfiguredProfileStore } from '../src/index.js'
import { createSharedProfileStore } from '../src/profiles/sharedStore.js'
import * as chromeLiveness from '../src/profiles/chromeLiveness.js'
import * as profileUsage from '../src/profiles/profileUsage.js'
import * as sharedLock from '../src/profiles/sharedLock.js'
import type { ChromeState } from '../src/profiles/chromeLiveness.js'
import { startAgentChrome } from '../src/app.js'
import { silentLogger } from '../src/logger.js'
import { FakeBrowser } from './fakes.js'
import type { ProfileBrowser } from '../src/browser/profileBrowser.js'
import { createAgentChromeTools } from '../src/tools/index.js'
import { createKeyedSerializer } from '../src/shared/browser/browser-lease.js'
import { createWindowTasks } from '../src/windows.js'
import { TabRegistry } from '../src/tabs.js'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'
const clean: Array<() => unknown> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const c of clean.splice(0).reverse()) await c()
})
function fixture(chromeState: () => ChromeState = () => 'ended') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-shared-ui-'))
  clean.push(() => removeTempHome(root))
  const home = path.join(root, 'local')
  const shared = path.join(root, 'shared')
  fs.mkdirSync(home)
  fs.mkdirSync(shared)
  const auth = path.join(root, 'auth.json')
  fs.writeFileSync(auth, JSON.stringify({ mcpToken: 'm'.repeat(64), adminToken: 'a'.repeat(64) }), {
    mode: 0o600,
  })
  const env = {
    BROCREW_CHROME_DATA: home,
    BROCREW_CHROME_AUTH: auth,
    BROCREW_CHROME_SHARED: shared,
    BROCREW_PLUGIN_OWNER_ID: '11111111-1111-4111-8111-111111111111',
    BROCREW_PLUGIN_OWNER_LABEL: 'Alpha',
  }
  const config = loadConfig(env)
  const store = createSharedProfileStore({
    home,
    shared,
    workspaceId: env.BROCREW_PLUGIN_OWNER_ID,
    workspaceLabel: 'Alpha',
    chromeState,
  })
  const browser = new FakeBrowser(store.dirOf)
  return { root, home, shared, env, config, store, browser }
}
it('closes the local profile and reports success only after its reservation is released', async () => {
  const chromeState = vi.fn(() => 'unknown' as const)
  const f = fixture(chromeState)
  f.store.create('fern', 'panel')
  f.store.create('cedar', 'panel')
  const lease = f.store.shared.acquire('fern')
  await f.browser.ensure('fern')
  await f.browser.ensure('cedar')
  const close = f.browser.close.bind(f.browser)
  const requested = vi.spyOn(f.browser, 'requestClose')
  const browser: ProfileBrowser = f.browser
  let pending = true
  browser.closeStatus = () => (pending ? 'closing' : undefined)
  let canRelease = false
  vi.spyOn(f.browser, 'close').mockImplementation(async (name) => {
    await close(name)
    if (name === 'fern' && canRelease) lease.release('confirmed')
  })
  const server = await startAgentChrome(f.config, {
    store: f.store,
    browser: f.browser,
    logger: silentLogger,
  })
  clean.push(() => server.close())
  const url = `http://127.0.0.1:${(server.httpServer.address() as { port: number }).port}/v1`
  const headers = { authorization: 'Bearer ' + 'a'.repeat(64), 'content-type': 'application/json' }
  const accepted = await fetch(url + '/profiles/fern/close', { method: 'POST', headers })
  expect(accepted.status).toBe(202)
  expect(await accepted.json()).toMatchObject({
    profile: { closeStatus: 'closing', inUseIn: 'Alpha' },
  })
  pending = false
  const apply = () =>
    fetch(url + '/configuration', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        payload: { action: 'close-profile', profile: 'fern' },
        configRevision: 0,
      }),
    })
  expect((await apply()).status).toBe(409)
  expect(f.store.shared.view('fern')).toMatchObject({ inUseIn: 'Alpha', inUseHere: true })
  canRelease = true
  expect((await apply()).status).toBe(200)
  expect(requested).toHaveBeenLastCalledWith('fern', expect.any(AbortSignal))
  expect(f.browser.state('fern')).toBeNull()
  expect(f.browser.state('cedar')).not.toBeNull()
  expect(f.store.shared.view('fern').inUseIn).toBeUndefined()
  expect(f.store.shared.view('fern').inUseHere).toBe(false)
  expect(chromeState).not.toHaveBeenCalled()
  expect(f.store.get('fern')?.enabled).toBe(true)
})
it('config uses only supplied capability, binds workspace identity and keeps files/downloads local', () => {
  const f = fixture()
  const released = sharedProfilesReleased(process.platform, sharedProfilesRelease)
  if (released)
    expect(f.config.shared).toEqual({
      root: f.shared,
      workspaceId: f.env.BROCREW_PLUGIN_OWNER_ID,
      workspaceLabel: 'Alpha',
      migrationApproved: true,
    })
  else expect(f.config.shared).toBeUndefined()
  expect(f.config.downloadsRoot.startsWith(f.home + path.sep)).toBe(true)
  expect(f.config.workspace.startsWith(f.home + path.sep)).toBe(true)
  const localEnv: Record<string, string | undefined> = {
    ...f.env,
    BROCREW_CHROME_SHARED: undefined,
  }
  expect(loadConfig(localEnv).shared).toBeUndefined()
  expect(createConfiguredProfileStore(loadConfig(localEnv)).shared).toBeUndefined()
  for (const id of ['', '../beta', 'space id']) {
    if (released)
      expect(() => loadConfig({ ...f.env, BROCREW_PLUGIN_OWNER_ID: id })).toThrow('identity')
    else expect(loadConfig({ ...f.env, BROCREW_PLUGIN_OWNER_ID: id }).shared).toBeUndefined()
  }
  expect(loadConfig({ ...f.env, BROCREW_CHROME_MIGRATION_QUALIFICATION: '{}' }).shared).toEqual(
    f.config.shared,
  )
})
async function serve(f: ReturnType<typeof fixture>, browser: ProfileBrowser = f.browser) {
  const server = await startAgentChrome(f.config, {
    store: f.store,
    browser,
    logger: silentLogger,
  })
  clean.push(() => server.close())
  const port = (server.httpServer.address() as { port: number }).port
  return `http://127.0.0.1:${port}/v1`
}
it.each([true, false])(
  'reports and settles a close from another workspace (accepted=%s)',
  async (accepted) => {
    const f = fixture()
    f.store.create('fern', 'panel')
    const reservation = f.store.shared.acquire('fern')
    clean.push(() => reservation.release('confirmed'))
    const otherHome = path.join(f.root, 'other')
    fs.mkdirSync(otherHome)
    const other = createSharedProfileStore({
      home: otherHome,
      shared: f.shared,
      workspaceId: 'other',
      workspaceLabel: 'Beta',
    })
    let answer!: (result: boolean) => void
    const requested = new Promise<boolean>((resolve) => {
      answer = resolve
    })
    const quit = vi.fn(
      async (_dir: string, _owner: sharedLock.ProcessIdentity, current: () => boolean) => {
        expect(current()).toBe(true)
        return requested
      },
    )
    const sweep = vi.fn(async () => {})
    const browser = createChromeBrowser(other, silentLogger, undefined, {
      requestForeignQuit: quit,
      killChrome: sweep,
    })
    vi.spyOn(chromeLiveness, 'readChromeProcessList').mockResolvedValue('fixture listing')
    vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('ended')
    const url = await serve({ ...f, store: other }, browser)
    const headers = { authorization: 'Bearer ' + 'a'.repeat(64) }
    const response = await fetch(url + '/profiles/fern/close', { method: 'POST', headers })
    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({
      profile: { closeStatus: 'closing', inUseIn: 'Alpha' },
    })
    expect(quit).toHaveBeenCalledOnce()
    expect(quit).toHaveBeenCalledWith(
      f.store.dirOf('fern'),
      expect.objectContaining({ pid: process.pid, birth: expect.any(String) }),
      expect.any(Function),
      expect.any(AbortSignal),
    )
    answer(accepted)
    await vi.waitFor(async () => {
      const settings = await fetch(url + '/configuration', { headers })
      expect(settings.status).toBe(200)
      const profile = (await settings.json()).profiles.find(
        (row: { name: string }) => row.name === 'fern',
      )
      expect(profile.closeStatus).toBe(accepted ? undefined : 'unconfirmed')
    })
    expect(f.store.shared.view('fern').inUseIn).toBe(accepted ? undefined : 'Alpha')
    expect(sweep).not.toHaveBeenCalled()
  },
)
it('shows a windowless local browser as closed while preserving its shared reservation', async () => {
  const f = fixture()
  f.store.create('fern', 'panel')
  const reservation = f.store.shared!.acquire('fern')
  clean.push(() => reservation.release())
  const url = await serve(f)
  const read = async () => {
    const response = await fetch(url + '/configuration', {
      headers: { authorization: 'Bearer ' + 'a'.repeat(64) },
    })
    return (await response.json()).profiles.find(
      (profile: { name: string }) => profile.name === 'fern',
    )
  }
  const open = { generation: 1, windowOpen: true }
  const state = vi.spyOn(f.browser, 'state').mockReturnValue(open)
  expect(await read()).toMatchObject({ open: true, inUseIn: 'Alpha' })
  const windowless = { generation: 1, windowOpen: false }
  state.mockReturnValue(windowless)
  const closed = await read()
  expect(closed).toMatchObject({
    open: false,
    reservedIn: 'Alpha',
    appliesAtNextLaunch: true,
  })
  expect(closed).not.toHaveProperty('inUseIn')
  state.mockReturnValue(null)
  expect(await read()).toMatchObject({ open: false, inUseIn: 'Alpha' })
})
it('waits asynchronously for a macOS reservation to end, even after a slow process listing', async () => {
  const f = fixture()
  // Only lease selection and interpretation of the supplied process list need to see macOS.
  // The registry, process identity and durable writes still use the real host.
  const onMac = <T>(run: () => T): T => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    try {
      return run()
    } finally {
      vi.unstubAllGlobals()
    }
  }
  const leaseHandle = profileUsage.sharedLeaseHandle
  vi.spyOn(profileUsage, 'sharedLeaseHandle').mockImplementationOnce((...args) =>
    onMac(() => leaseHandle(...args)),
  )
  const inspectChrome = chromeLiveness.inspectChrome
  const inspect = vi.spyOn(chromeLiveness, 'inspectChrome')
  inspect.mockImplementation((dir, inspection) =>
    inspection?.list ? onMac(() => inspectChrome(dir, inspection)) : inspectChrome(dir, inspection),
  )
  const store = createSharedProfileStore({
    home: f.home,
    shared: f.shared,
    workspaceId: f.env.BROCREW_PLUGIN_OWNER_ID,
    workspaceLabel: 'Alpha',
  })
  store.create('fern', 'panel')
  const reservation = store.shared.acquire('fern')
  const stop = new AbortController()
  clean.push(() => stop.abort())
  const dir = store.dirOf('fern')
  const listing = vi.spyOn(chromeLiveness, 'readChromeProcessList')
  const { pid, birth } = sharedLock.identity()
  const contender = path.join(
    f.shared,
    'registry.lock',
    `${pid}.${Buffer.from(birth).toString('base64url')}.00000000-0000-0000-0000-000000000001`,
  )
  fs.mkdirSync(contender)
  fs.writeFileSync(path.join(contender, 'ticket'), '1')
  const acquireLock = sharedLock.withSharedLock
  const lock = vi.spyOn(sharedLock, 'withSharedLock').mockImplementationOnce((root, owner, fn) => {
    // Let the test settle on revisions whose lease publication has no lock wait bound.
    return acquireLock(root, owner, fn, 0)
  })
  let settleListing!: (snapshot: string) => void
  const slowListing = new Promise<string>((resolve) => {
    settleListing = resolve
  })
  listing.mockReturnValueOnce(slowListing).mockResolvedValue(' 123 /sbin/launchd\n')
  const time = vi.spyOn(Date, 'now')
  const released = reservation.releaseAfterExit?.(stop.signal).catch((error: unknown) => error)
  expect(listing).toHaveBeenCalledOnce()
  expect(store.shared.view('fern').inUseIn).toBe('Alpha')
  time.mockReturnValue(Date.now() + 11_000)
  settleListing(
    ` 123 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=${dir}\n`,
  )
  await vi.waitFor(() => expect(lock).toHaveBeenCalledOnce())
  expect(store.shared.view('fern').inUseIn).toBe('Alpha')
  fs.unlinkSync(path.join(contender, 'ticket'))
  fs.rmdirSync(contender)
  expect(await released).toBe(true)
  expect(lock.mock.calls.map((call) => call[3])).toEqual([0, 0])
  expect(listing).toHaveBeenCalledTimes(2)
  expect(store.shared.view('fern').inUseIn).toBeUndefined()
  const successor = store.shared.acquire('fern')
  expect(reservation.release()).toBe(true)
  expect(store.shared.view('fern').inUseIn).toBe('Alpha')
  // The successor never starts Chrome. Its cleanup needs no native process listing.
  inspect.mockReturnValueOnce('ended')
  successor.release()
})
it('returns the reserved-name refusal from shared profile creation', async () => {
  const f = fixture()
  const url = await serve(f)
  const response = await fetch(url + '/configuration', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + 'a'.repeat(64), 'content-type': 'application/json' },
    body: JSON.stringify({
      configRevision: 0,
      payload: { action: 'create-profile', profile: 'local-fern' },
    }),
  })
  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ error: 'Profile name is invalid or reserved.' })
  expect(f.store.get('local-fern')).toBeUndefined()
})
it('fresh admin warning binds the immutable identity/revision; agent bearer cannot delete', async () => {
  const f = fixture()
  f.store.create('fern', 'panel')
  const url = (await serve(f)) + '/profiles'
  const read = async () =>
    (await (await fetch(url, { headers: { authorization: 'Bearer ' + 'a'.repeat(64) } })).json())
      .profiles[0]
  const remove = async (confirmation?: string, token = 'a'.repeat(64)) =>
    fetch(url + '/fern/delete', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: 'fern', deleteConfirmation: confirmation }),
    })
  const original = await read()
  expect(original).toMatchObject({ shared: true, onIn: ['Alpha'], status: 'ready' })
  expect((await remove(original.deleteConfirmation, 'm'.repeat(64))).status).toBe(401)
  expect((await remove()).status).toBe(409)
  // A workspace flag change makes the confirmation already shown stale.
  f.store.setFlags('fern', { enabled: true })
  expect((await remove(original.deleteConfirmation)).status).toBe(409)
  const lease = f.store.shared.acquire('fern')
  expect((await remove((await read()).deleteConfirmation)).status).toBe(409)
  lease.release()
  expect((await remove((await read()).deleteConfirmation)).status).toBe(200)
})

it.each(['/v1/profiles', '/v1/configuration'])(
  '%s reflects profile quit and crash without hiding orphan Chrome',
  async (route) => {
    const f = fixture()
    const ownerHome = path.join(f.root, 'beta')
    fs.mkdirSync(ownerHome)
    let ownerState: 'alive' | 'gone' = 'alive'
    let chromeState: 'live' | 'ended' | 'unknown' = 'live'
    const owner = createSharedProfileStore({
      home: ownerHome,
      shared: f.shared,
      workspaceId: 'beta',
      workspaceLabel: 'QA Beta',
      processIdentity: { pid: 314159, birth: 'fictional-owner-birth' },
      chromeState: () => chromeState,
    })
    let unreadable = false
    const observer = createSharedProfileStore({
      home: f.home,
      shared: f.shared,
      workspaceId: 'alpha',
      workspaceLabel: 'QA Alpha',
      ownerState: () => ownerState,
      chromeState: (dir) => {
        if (unreadable && path.basename(dir) === 'fern') throw new Error('fictional lookup failed')
        return chromeState
      },
    })
    owner.create('fern', 'panel')
    owner.create('cedar', 'panel')
    const server = await startAgentChrome(f.config, {
      store: observer,
      browser: new FakeBrowser(observer.dirOf),
      logger: silentLogger,
    })
    clean.push(() => server.close())
    const url = `http://127.0.0.1:${(server.httpServer.address() as { port: number }).port}${route}`
    const read = async (name = 'fern') => {
      const response = await fetch(url, { headers: { authorization: 'Bearer ' + 'a'.repeat(64) } })
      expect(response.status).toBe(200)
      return (await response.json()).profiles.find(
        (profile: { name: string }) => profile.name === name,
      )
    }

    const quit = owner.shared.acquire('fern')
    expect(await read()).toMatchObject({ inUseIn: 'QA Beta', open: false })
    chromeState = 'ended'
    expect(quit.release()).toBe(true)
    expect(await read()).toMatchObject({ open: false })
    expect((await read()).inUseIn).toBeUndefined()

    owner.shared.acquire('fern')
    owner.shared.acquire('cedar')
    chromeState = 'live'
    ownerState = 'gone'
    expect(await read()).toMatchObject({ inUseIn: 'QA Beta', open: false })
    chromeState = 'unknown'
    expect((await read()).inUseIn).toBe('QA Beta')
    chromeState = 'ended'
    const registry = path.join(f.shared, 'registry.json')
    const before = fs.readFileSync(registry, 'utf8')
    unreadable = true
    expect(await read()).toMatchObject({ inUseIn: 'QA Beta', open: false })
    expect(await read('cedar')).toMatchObject({ appliesAtNextLaunch: false, open: false })
    unreadable = false
    expect(await read()).toMatchObject({ open: false, appliesAtNextLaunch: false })
    expect((await read()).inUseIn).toBeUndefined()
    expect(fs.readFileSync(registry, 'utf8')).toBe(before)

    const successor = observer.shared.acquire('fern')
    ownerState = 'alive'
    expect((await read()).inUseIn).toBe('QA Alpha')
    successor.release()
  },
)

function observeDepartedFern(f: ReturnType<typeof fixture>) {
  const observer = createSharedProfileStore({
    home: f.home,
    shared: f.shared,
    workspaceId: 'observer',
    workspaceLabel: 'QA Observer',
    ownerState: () => 'gone',
  })
  f.store.create('fern', 'panel')
  const predecessor = f.store.shared.acquire('fern')
  return { observer, predecessor }
}

it('keeps a successor visible while a settings read is observing its predecessor', async () => {
  // The store captures its lease-release inspector during construction.
  const inspect = vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('ended')
  const { observer, predecessor } = observeDepartedFern(fixture())
  const listing = Promise.withResolvers<string | null>()
  vi.spyOn(chromeLiveness, 'readChromeProcessList').mockReturnValue(listing.promise)
  const view = observer.shared.observeViews()
  await vi.waitFor(() => expect(chromeLiveness.readChromeProcessList).toHaveBeenCalledOnce())
  expect(predecessor.release()).toBe(true)
  const successor = observer.shared.acquire('fern')
  predecessor.release('confirmed')
  listing.resolve('fictional listing')
  expect((await view)('fern').inUseIn).toBe('QA Observer')
  expect(inspect).toHaveBeenCalledOnce()
  expect(successor.release()).toBe(true)
  expect(inspect).toHaveBeenCalledTimes(2)
})

it('returns Settings with the existing badge while a slow process list runs, then remembers the result', async () => {
  const f = fixture()
  vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('ended')
  const { observer } = observeDepartedFern(f)
  const listing = Promise.withResolvers<string | null>()
  const list = vi.spyOn(chromeLiveness, 'readChromeProcessList').mockReturnValue(listing.promise)
  const server = await startAgentChrome(f.config, {
    store: observer,
    browser: new FakeBrowser(observer.dirOf),
    logger: silentLogger,
  })
  clean.push(() => server.close())
  const port = (server.httpServer.address() as { port: number }).port
  const read = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/v1/configuration`, {
      headers: { authorization: 'Bearer ' + 'a'.repeat(64) },
    })
    expect(response.status).toBe(200)
    return (await response.json()).profiles[0]
  }
  // The listing outlasts the read's wait: Settings answers with the badge it already had.
  expect(await read()).toMatchObject({ inUseIn: 'Alpha', open: false })
  // A read while that listing still runs neither waits nor starts another one.
  const started = performance.now()
  expect(await read()).toMatchObject({ inUseIn: 'Alpha' })
  expect(performance.now() - started).toBeLessThan(1000)
  expect(list).toHaveBeenCalledOnce()
  listing.resolve('fictional listing')
  await vi.waitFor(async () => expect((await read()).inUseIn).toBeUndefined())
  // The ended lease is remembered: later reads look at no process again.
  await read()
  await read()
  expect(list).toHaveBeenCalledOnce()
})
it('a process list that never answers is stopped after its bound, and a later read observes again', async () => {
  vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('ended')
  const { observer } = observeDepartedFern(fixture())
  const signals: AbortSignal[] = []
  const list = vi.spyOn(chromeLiveness, 'readChromeProcessList').mockImplementation((signal) => {
    signals.push(signal)
    // The first listing hangs, as when Windows' process query stops answering.
    if (signals.length > 1) return Promise.resolve('fictional listing')
    return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null)))
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    expect((await observer.shared.observeViews())('fern').inUseIn).toBe('Alpha')
    expect((await observer.shared.observeViews())('fern').inUseIn).toBe('Alpha')
    expect(list).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(60_000)
    expect(signals[0]!.aborted).toBe(true)
    await new Promise((resolve) => setImmediate(resolve))
    // The slot is free again: the next read observes afresh and the stale lease clears.
    expect((await observer.shared.observeViews())('fern').inUseIn).toBeUndefined()
    expect(list).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})
it('shared tool listing includes profiles with the enabled flag off', async () => {
  const f = fixture()
  f.store.create('fern', 'panel')
  f.store.setFlags('fern', { enabled: false })
  const tabs = new TabRegistry()
  const tools = createAgentChromeTools({
    store: f.store,
    browser: f.browser,
    tabs,
    windows: createWindowTasks({ browser: f.browser }),
    serializer: createKeyedSerializer(),
    guard: () => ({ roots: [f.config.workspace], hostHome: '', mount: '', maxBytes: 1000 }),
    downloadsRoot: f.config.downloadsRoot,
  })
  const result = await tools
    .find((t) => t.definition.name === 'list_browser_profiles')!
    .execute({}, {})
  expect(JSON.stringify(result)).toContain('fern')
  expect(f.store.list()).toHaveLength(1)
})

it('set_setting refuses a foreign owner and keeps the reservation through atomic Preferences publication', async () => {
  const f = fixture()
  f.store.create('fern', 'panel')
  f.store.setFlags('fern', { allowSettings: true })
  const home = path.join(f.root, 'beta')
  fs.mkdirSync(home)
  const other = createSharedProfileStore({
    home,
    shared: f.shared,
    workspaceId: 'beta',
    workspaceLabel: 'QA Beta',
    chromeState: () => 'ended',
  })
  other.setFlags('fern', { enabled: true })
  const browser = new FakeBrowser(other.dirOf)
  const tools = createAgentChromeTools({
    store: other,
    browser,
    tabs: new TabRegistry(),
    windows: createWindowTasks({ browser }),
    serializer: createKeyedSerializer(),
    guard: () => ({ roots: [home], hostHome: '', mount: '', maxBytes: 1000 }),
    downloadsRoot: home,
  })
  const setting = tools.find((t) => t.definition.name === 'set_setting')!
  const preferences = path.join(f.store.dirOf('fern'), 'Default', 'Preferences')
  fs.mkdirSync(path.dirname(preferences))
  fs.writeFileSync(preferences, JSON.stringify({ translate: { enabled: true } }))
  const lease = f.store.shared.acquire('fern')
  await expect(
    setting.execute({ profile: 'fern', key: 'translate.enabled', value: false }, {}),
  ).rejects.toThrow('in use')
  expect(JSON.parse(fs.readFileSync(preferences, 'utf8')).translate.enabled).toBe(true)
  lease.release()
  const rename = fs.renameSync
  let observed = false
  vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
    if (destination === preferences) {
      observed = true
      expect(() => f.store.shared.acquire('fern')).toThrow(/use/)
    }
    return rename(source, destination)
  })
  const result = await setting.execute(
    { profile: 'fern', key: 'translate.enabled', value: false },
    {},
  )
  expect(result).toMatchObject({ content: [{ type: 'text' }] })
  expect(observed).toBe(true)
  expect(JSON.parse(fs.readFileSync(preferences, 'utf8')).translate.enabled).toBe(false)
  f.store.shared.acquire('fern').release()
})

it('an agent deleting a shared profile hears who can, and its Chrome stays open', async () => {
  const f = fixture()
  f.store.create('fern', 'panel')
  await f.browser.ensure('fern')
  const tools = createAgentChromeTools({
    store: f.store,
    browser: f.browser,
    tabs: new TabRegistry(),
    windows: createWindowTasks({ browser: f.browser }),
    serializer: createKeyedSerializer(),
    guard: () => ({ roots: [f.config.workspace], hostHome: '', mount: '', maxBytes: 1000 }),
    downloadsRoot: f.config.downloadsRoot,
  })
  await expect(
    tools
      .find((t) => t.definition.name === 'delete_browser_profile')!
      .execute({ profile: 'fern' }, {}),
  ).rejects.toThrow(/only the user can delete it, in Settings → Plugins → Chrome/)
  expect(f.browser.state('fern')).not.toBeNull()
  expect(f.store.get('fern')).toBeDefined()
})
