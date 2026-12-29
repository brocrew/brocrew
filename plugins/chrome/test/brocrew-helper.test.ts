import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import type { BrowserContext } from 'playwright-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BrocrewHelper,
  HELPER_FILES,
  HELPER_VERSION,
  HELPER_PROTOCOL,
  copyHelper,
  offInLastSession,
} from '../src/browser/brocrewHelper.js'
import { HELPER_ID, listExtensions } from '../src/extensions.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'
import { holdBriefly } from '../../shared/test/held-file.js'

const shipped = fileURLToPath(new URL('../helper/', import.meta.url))
const WORKER = HELPER_FILES[1]!.name
const workerSource = fs.readFileSync(path.join(shipped, WORKER), 'utf8')
const MARKER = 'about:blank#new-tab-0f8fad5b-d9cb-469f-a165-70867728950e'

type Rule = { id: number; condition: { requestDomains: string[] } }
/** A worker that runs the shipped worker, with Chrome's tabs API faked. */
class FakeWorker extends EventEmitter {
  created: Array<Record<string, unknown>> = []
  menu = new Map<string, Record<string, unknown>>()
  sandbox: vm.Context
  evaluate: (fn: unknown, arg?: unknown) => Promise<unknown>
  crashed = false
  constructor(
    readonly fixture: Fixture,
    readonly address = `chrome-extension://${HELPER_ID}/${WORKER}`,
  ) {
    super()
    const runtime: { lastError?: { message: string } } = {}
    this.sandbox = vm.createContext({
      chrome: {
        runtime,
        contextMenus: {
          create: (item: Record<string, unknown>, done: () => void) => {
            queueMicrotask(() => {
              const id = String(item.id)
              if (this.menu.has(id)) runtime.lastError = { message: 'duplicate id' }
              else this.menu.set(id, { ...item })
              done()
              delete runtime.lastError
            })
          },
          update: async (id: string, changes: Record<string, unknown>) => {
            if (fixture.menuFails) throw new Error('Cannot update menu')
            this.menu.set(id, { ...this.menu.get(id), ...changes })
          },
        },
        // Chrome keeps the rules itself: a new worker finds them, a removed helper doesn't.
        declarativeNetRequest: {
          updateSessionRules: async (change: { removeRuleIds: number[]; addRules: Rule[] }) => {
            fixture.rules = [
              ...fixture.rules.filter((rule) => !change.removeRuleIds.includes(rule.id)),
              ...change.addRules,
            ]
          },
        },
        tabs: {
          create: async (options: Record<string, unknown>) => {
            if (fixture.refuse) throw new Error('No window with id: 7.')
            this.created.push(options)
            return { id: 40 + this.created.length, windowId: fixture.landIn ?? options.windowId }
          },
        },
      },
    })
    vm.runInContext(workerSource, this.sandbox)
    this.evaluate = async (fn, arg) => {
      this.fixture.evaluated.push(arg)
      if (this.fixture.evaluateFails) throw new Error('Execution context was destroyed')
      if (this.fixture.evaluateHangs || this.crashed) return new Promise(() => undefined)
      return vm.runInContext(`(${String(fn)})(${JSON.stringify(arg)})`, this.sandbox)
    }
  }
  url() {
    return this.address
  }
}
class Fixture extends EventEmitter {
  workers: FakeWorker[] = []
  sent: Array<{ method: string; params?: Record<string, unknown> }> = []
  evaluated: unknown[] = []
  rules: Rule[] = []
  sessions = 0
  detached = 0
  installed: boolean | undefined = undefined
  getExtensionsMissing = false
  loadFails = false
  loadId = HELPER_ID
  startsWorker = true
  workerDelayMs = 1
  protocol: unknown = undefined
  refuse = false
  menuFails = false
  landIn: number | undefined
  evaluateFails = false
  evaluateHangs = false
  detachHangs = false
  /** Service workers that sites keep in this Chrome, by address; asked for through a page. */
  siteWorkers: string[] = []
  pageOpen = false
  pages() {
    return this.pageOpen ? [{ context: () => this }] : []
  }
  async newCDPSession() {
    const heard = new EventEmitter()
    return Object.assign(heard, {
      detach: async () => undefined,
      send: async (method: string, params?: { scopeURL: string }) => {
        if (method === 'ServiceWorker.unregister')
          this.siteWorkers = this.siteWorkers.filter((one) => one !== params!.scopeURL)
        else
          setTimeout(() =>
            heard.emit('ServiceWorker.workerRegistrationUpdated', {
              registrations: this.siteWorkers.map((scopeURL) => ({ scopeURL })),
            }),
          )
      },
    })
  }
  serviceWorkers() {
    return this.workers as unknown as ReturnType<BrowserContext['serviceWorkers']>
  }
  browser() {
    return {
      newBrowserCDPSession: async () => {
        this.sessions++
        return {
          detach: async () => {
            this.detached++
            if (this.detachHangs) await new Promise(() => undefined)
          },
          send: async (method: string, params?: Record<string, unknown>) => {
            this.sent.push({ method, params })
            if (method === 'Extensions.getExtensions') {
              if (this.getExtensionsMissing)
                throw new Error("'Extensions.getExtensions' wasn't found")
              return {
                extensions:
                  this.installed === undefined
                    ? []
                    : [
                        {
                          id: HELPER_ID,
                          name: 'BroCrew helper',
                          version: '1',
                          path: '',
                          enabled: this.installed,
                        },
                      ],
              }
            }
            if (method === 'Target.getTargets')
              return {
                targetInfos: this.workers
                  .filter((worker) => !worker.crashed)
                  .map((worker) => ({ type: 'service_worker', url: worker.url() })),
              }
            if (method === 'Extensions.uninstall') {
              this.installed = undefined
              this.rules = []
              for (const worker of this.workers.splice(0)) worker.emit('close')
              return {}
            }
            if (method === 'Extensions.loadUnpacked') {
              if (this.loadFails) throw new Error('Method not available.')
              this.installed = true
              for (const worker of this.workers.splice(0)) worker.emit('close')
              if (this.startsWorker)
                setTimeout(() => {
                  const worker = new FakeWorker(this)
                  if (this.protocol !== undefined)
                    vm.runInContext(
                      `globalThis.brocrewHelper = { protocol: ${JSON.stringify(this.protocol)} }`,
                      worker.sandbox,
                    )
                  this.workers.push(worker)
                  this.emit('serviceworker', worker)
                }, this.workerDelayMs)
              return { id: this.loadId }
            }
            throw new Error(method)
          },
        }
      },
    }
  }
  /** The worker's process ends. Playwright still lists the worker and says nothing. */
  crash() {
    for (const worker of this.workers) worker.crashed = true
  }
  /** The worker stops, as an idle MV3 worker does. */
  sleep() {
    for (const worker of this.workers.splice(0)) worker.emit('close')
  }
}
const homes: string[] = []
afterEach(() => removeTempHomes(homes.splice(0)))
function setup(
  opts: {
    profileName?: string
    allowed?: () => boolean
    off?: boolean
    name?: () => string
  } = {},
) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional helper '))
  homes.push(home)
  const profileDir = path.join(home, opts.profileName ?? 'Fern’s profile ünïcode')
  fs.mkdirSync(profileDir)
  const fixture = new Fixture()
  const remembered = { off: opts.off === true, calls: [] as boolean[] }
  // The helper's own reasons, so a failed install names its cause.
  const logged: string[] = []
  const keep = (msg: string, fields?: Record<string, unknown>) =>
    logged.push(`${msg} ${JSON.stringify(fields ?? {})}`)
  const helper = new BrocrewHelper({
    context: fixture as unknown as BrowserContext,
    profileDir,
    source: shipped,
    allowed: opts.allowed ?? (() => true),
    rememberedOff: () => remembered.off,
    ...(opts.name ? { profileName: opts.name } : {}),
    remember: (off) => {
      remembered.off = off
      remembered.calls.push(off)
    },
    logger: { info: keep, warn: keep, error: keep },
  })
  /** Installs, and requires it to be ready, naming the helper's reason when it is not. */
  const installed = async () =>
    expect(await helper.install(), `the helper did not install: ${logged.join('; ')}`).toBe('ready')
  return { fixture, helper, installed, profileDir, home, remembered }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const methods = (fixture: Fixture) => fixture.sent.map((s) => s.method)

describe('the shipped helper extension', () => {
  it('has the fixed id, only the menu and blocking permissions, one worker, and the checked hashes', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(shipped, 'manifest.json'), 'utf8'))
    expect(manifest).toMatchObject({
      manifest_version: 3,
      name: 'BroCrew helper',
      background: { service_worker: WORKER },
    })
    expect(manifest.permissions).toEqual(['contextMenus', 'declarativeNetRequest'])
    // An action key would make a click run it instead of opening the menu.
    expect(manifest.action).toBeUndefined()
    expect(manifest.host_permissions).toBeUndefined()
    expect(manifest.externally_connectable).toBeUndefined()
    const key = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex')
    const id = [...key.slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('')
    expect(id).toBe(HELPER_ID)
    expect(fs.readdirSync(shipped).sort()).toEqual(HELPER_FILES.map((f) => f.name).sort())
    for (const file of HELPER_FILES)
      expect(
        createHash('sha256')
          .update(fs.readFileSync(path.join(shipped, file.name)))
          .digest('hex'),
      ).toBe(file.sha256)
    expect(WORKER, 'a changed worker needs a new name').toBe(
      `worker-${HELPER_FILES[1]!.sha256.slice(0, 8)}.js`,
    )
  })
  it('place-tab opens an inactive tab in the given window and refuses anything else', async () => {
    const fixture = new Fixture()
    const worker = new FakeWorker(fixture)
    const run = (job: string, input: unknown) =>
      vm.runInContext(
        `globalThis.brocrewHelper.run(${JSON.stringify(job)}, ${JSON.stringify(input)})`,
        worker.sandbox,
      )
    expect(await run('place-tab', { windowId: 7, url: MARKER })).toEqual({ ok: true, windowId: 7 })
    expect(worker.created).toEqual([{ windowId: 7, url: MARKER, active: false }])
    for (const input of [
      { windowId: 7, url: 'https://fictional.invalid/' },
      { windowId: '7', url: MARKER },
      null,
    ])
      expect(await run('place-tab', input)).toMatchObject({ ok: false, created: false })
    expect(await run('open-anything', {})).toMatchObject({ ok: false, created: false })
    fixture.refuse = true
    expect(await run('place-tab', { windowId: 7, url: MARKER })).toMatchObject({
      ok: false,
      created: false,
    })
    expect(worker.created).toHaveLength(1)
    expect(vm.runInContext('globalThis.brocrewHelper.jobs', worker.sandbox)).toEqual([
      'profile-name',
      'block-sites',
      'place-tab',
    ])
  })
})

describe('the profile name in the helper menu', () => {
  const lines = (worker: FakeWorker) => [...worker.menu.values()]
  const line = (name: string) => ({
    id: 'profile-name',
    title: `Profile: ${name}`,
    contexts: ['action'],
    enabled: false,
  })
  it('shows one line with the name after installing, and the new name after a rename', async () => {
    let name = 'Fern & Cedar'
    const { fixture, helper, installed } = setup({ name: () => name })
    await installed()
    await settle()
    expect(lines(fixture.workers[0])).toEqual([line('Fern && Cedar')])
    name = 'Juniper'
    await helper.renamed()
    expect(lines(fixture.workers[0])).toEqual([line('Juniper')])
  })
  it('wakes a stopped worker to show a new name', async () => {
    let name = 'Fern'
    const { fixture, helper, installed } = setup({ name: () => name })
    await installed()
    fixture.sleep()
    await settle()
    name = 'Juniper'
    await helper.renamed()
    await settle()
    expect(lines(fixture.workers[0])).toEqual([line('Juniper')])
  })
  it('stays ready and places tabs when Chrome refuses the menu line', async () => {
    const { fixture, helper, installed } = setup({ name: () => 'Fern' })
    fixture.menuFails = true
    await installed()
    await settle()
    expect(helper.state).toBe('ready')
    expect(await helper.place(7, MARKER)).toEqual({ created: true, windowId: 7 })
  })
})

describe('installing the helper', () => {
  it('installs even when Chrome starts its worker after five seconds', async () => {
    vi.useFakeTimers()
    try {
      const { fixture, helper } = setup()
      fixture.workerDelayMs = 5_001
      const installing = helper.install()
      await vi.advanceTimersByTimeAsync(fixture.workerDelayMs)
      expect(await installing).toBe('ready')
    } finally {
      vi.useRealTimers()
    }
  })
  it('stops waiting for a worker when Chrome closes', async () => {
    const { fixture, helper } = setup()
    fixture.startsWorker = false
    const installing = helper.install()
    await vi.waitFor(() => expect(methods(fixture)).toContain('Extensions.loadUnpacked'))
    fixture.emit('close')
    expect(await installing).toBe('unavailable')
    expect(fixture.listenerCount('serviceworker')).toBe(0)
    expect(fixture.detached).toBe(fixture.sessions)
  })
  it('turns on a fresh helper even when the ordinary install is still waiting for a worker', async () => {
    const { fixture, helper } = setup()
    fixture.startsWorker = false
    const installing = helper.install()
    await vi.waitFor(() => expect(methods(fixture)).toContain('Extensions.loadUnpacked'))
    fixture.startsWorker = true
    expect(await helper.turnOn()).toBe('ready')
    await installing
    expect(helper.state).toBe('ready')
    expect(methods(fixture).filter((method) => method === 'Extensions.loadUnpacked')).toHaveLength(
      2,
    )
    expect(methods(fixture)).toContain('Extensions.uninstall')
    expect(fixture.listenerCount('serviceworker')).toBe(0)
  })
  it('copies verified files into the profile, loads them over the pipe and checks the worker', async () => {
    const { fixture, helper, profileDir } = setup()
    expect(await helper.install()).toBe('ready')
    const folder = path.join(profileDir, 'brocrew-helper', HELPER_VERSION)
    expect(fixture.sent.find((s) => s.method === 'Extensions.loadUnpacked')!.params).toEqual({
      path: folder,
    })
    for (const file of HELPER_FILES) {
      expect(fs.lstatSync(path.join(folder, file.name)).isFile()).toBe(true)
      expect(fs.readFileSync(path.join(folder, file.name))).toEqual(
        fs.readFileSync(path.join(shipped, file.name)),
      )
    }
    expect(fixture.detached).toBe(fixture.sessions)
  })
  it('refuses planted files and links without changing immutable version files', async () => {
    const { helper, profileDir, home } = setup()
    const folder = path.join(profileDir, 'brocrew-helper', HELPER_VERSION)
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'extra.js'), 'planted')
    fs.writeFileSync(path.join(home, 'elsewhere.js'), 'outside')
    fs.symlinkSync(path.join(home, 'elsewhere.js'), path.join(folder, WORKER))
    expect(await helper.install()).toBe('unavailable')
    expect(fs.readdirSync(folder).sort()).toEqual(['extra.js', WORKER])
    expect(fs.lstatSync(path.join(folder, WORKER)).isSymbolicLink()).toBe(true)
    expect(fs.readFileSync(path.join(home, 'elsewhere.js'), 'utf8')).toBe('outside')
  })
  it('refuses changed shipped bytes, a linked shipped file and a linked folder, loading nothing', () => {
    const { profileDir, home } = setup()
    const copy = path.join(home, 'shipped')
    fs.mkdirSync(copy)
    for (const file of HELPER_FILES)
      fs.copyFileSync(path.join(shipped, file.name), path.join(copy, file.name))
    fs.appendFileSync(path.join(copy, WORKER), '\n// changed')
    expect(() => copyHelper(copy, profileDir)).toThrow()
    fs.rmSync(path.join(copy, WORKER))
    fs.symlinkSync(path.join(shipped, WORKER), path.join(copy, WORKER))
    expect(() => copyHelper(copy, profileDir)).toThrow()
    fs.rmSync(path.join(profileDir, 'brocrew-helper'), { recursive: true, force: true })
    fs.symlinkSync(home, path.join(profileDir, 'brocrew-helper'))
    expect(() => copyHelper(shipped, profileDir)).toThrow()
  })
  it.runIf(process.platform === 'win32')(
    'puts the helper in place although another program briefly holds one of its files',
    () => {
      const { profileDir } = setup()
      const rename = fs.renameSync
      vi.spyOn(fs, 'renameSync').mockImplementationOnce((from, to) => {
        holdBriefly(path.join(String(from), WORKER))
        rename(from, to)
      })
      const folder = copyHelper(shipped, profileDir)
      expect(fs.readdirSync(folder).sort()).toEqual(['manifest.json', WORKER])
      expect(fs.readdirSync(path.dirname(folder))).toEqual([HELPER_VERSION])
    },
    90_000,
  )
  it.runIf(process.platform === 'win32')(
    'uses the helper another start put in place first',
    () => {
      const { profileDir } = setup()
      const rename = fs.renameSync
      vi.spyOn(fs, 'renameSync').mockImplementationOnce((from, to) => {
        fs.cpSync(String(from), String(to), { recursive: true })
        rename(from, to)
      })
      expect(path.basename(copyHelper(shipped, profileDir))).toBe(HELPER_VERSION)
    },
    30_000,
  )
  it('coexists with other immutable helper versions in an explicit shared root', () => {
    const { profileDir, home } = setup()
    const root = path.join(home, 'shared-helper')
    fs.mkdirSync(root)
    const old = path.join(root, 'p1-old-version')
    fs.mkdirSync(old)
    fs.writeFileSync(path.join(old, WORKER), 'fictional old holder')
    const folder = copyHelper(shipped, profileDir, root)
    expect(HELPER_PROTOCOL).toBe(1)
    expect(folder).toBe(path.join(root, HELPER_VERSION))
    const inode = fs.statSync(path.join(folder, WORKER)).ino
    expect(copyHelper(shipped, profileDir, root)).toBe(folder)
    expect(fs.statSync(path.join(folder, WORKER)).ino).toBe(inode)
    expect(fs.readFileSync(path.join(old, WORKER), 'utf8')).toBe('fictional old holder')
    fs.appendFileSync(path.join(folder, WORKER), 'tampered')
    expect(() => copyHelper(shipped, profileDir, root)).toThrow()
    expect(fs.readFileSync(path.join(folder, WORKER), 'utf8')).toContain('tampered')
  })
  it('does not load after extensions are revoked during helper inspection', async () => {
    let allowed = true
    const { helper, fixture } = setup({ allowed: () => allowed })
    const original = fixture.browser.bind(fixture)
    fixture.browser = () => {
      const driver = original()
      const opening = driver.newBrowserCDPSession
      driver.newBrowserCDPSession = async () => {
        const session = await opening()
        const send = session.send
        session.send = async (method, params) => {
          const result = await send(method, params)
          if (method === 'Extensions.getExtensions') allowed = false
          return result
        }
        return session
      }
      return driver
    }
    expect(await helper.install()).toBe('unavailable')
    expect(methods(fixture)).not.toContain('Extensions.loadUnpacked')
    expect(methods(fixture)).not.toContain('Extensions.uninstall')
  })
  it('loads nothing in a profile where BroCrew remembers the person turned it off', async () => {
    const { fixture, helper } = setup({ off: true })
    expect(await helper.install()).toBe('off')
    expect(fixture.sessions).toBe(0)
    expect(await helper.place(7, MARKER)).toEqual({ created: false, helper: 'off' })
    expect(methods(fixture)).not.toContain('Extensions.loadUnpacked')
  })
  it('reads the switch Chrome recorded in the last session, list or bit-mask form', () => {
    for (const [reasons, off] of [
      [[1], true],
      [1, true],
      [[], false],
      [0, false],
    ] as const) {
      const { profileDir } = setup()
      const folder = copyHelper(shipped, profileDir)
      fs.mkdirSync(path.join(profileDir, 'Default'))
      fs.writeFileSync(
        path.join(profileDir, 'Default', 'Preferences'),
        JSON.stringify({
          extensions: {
            settings: { [HELPER_ID]: { path: folder, location: 4, disable_reasons: reasons } },
          },
        }),
      )
      expect(offInLastSession(profileDir)).toBe(off)
      expect(listExtensions(profileDir)).toEqual([
        expect.objectContaining({ id: HELPER_ID, enabled: !off, builtIn: true, unpacked: true }),
      ])
    }
    expect(offInLastSession(setup().profileDir)).toBe(false)
  })
  it.each([
    ['Chrome refuses the load', (f: Fixture) => (f.loadFails = true)],
    ['another id comes back', (f: Fixture) => (f.loadId = 'a'.repeat(32))],
    ['the worker speaks another protocol', (f: Fixture) => (f.protocol = 2)],
  ])('is unavailable, never throwing, when %s', async (_, fault) => {
    const { fixture, helper } = setup()
    fault(fixture)
    expect(await helper.install()).toBe('unavailable')
    expect(await helper.place(1, MARKER)).toEqual({
      created: false,
      helper: 'unavailable',
    })
    expect(fixture.detached).toBe(fixture.sessions)
  })
  it.each([
    ['after a successful install', (f: Fixture) => f],
    ['after the person turned it off', (f: Fixture) => (f.installed = false)],
    ['after Chrome refused the load', (f: Fixture) => (f.loadFails = true)],
  ])('a missing detach reply does not hold a completed install or Turn on, %s', async (_, set) => {
    const { fixture, helper } = setup()
    set(fixture)
    fixture.detachHangs = true
    // Counted on the timer clock, so the helper's own waits count and a paused runner does not.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const waited = async (work: Promise<unknown>) => {
        let done = false
        void work.then(() => (done = true))
        let ms = 0
        while (!done && ms < 5_000) {
          await vi.advanceTimersByTimeAsync(10)
          ms += 10
        }
        expect(done, 'still waiting after 5 s on the timer clock').toBe(true)
        return ms
      }
      const install = await waited(helper.install())
      expect(install).toBeLessThan(600)
      expect(install + (await waited(helper.turnOn()))).toBeLessThan(1200)
      // Every session still asked Chrome to detach; only the wait for its reply is bounded.
      expect(fixture.detached).toBe(fixture.sessions)
    } finally {
      vi.useRealTimers()
    }
  })
  it('stops when the profile changes mid-install', async () => {
    let allowed = true
    const { fixture, helper } = setup({ allowed: () => allowed })
    fixture.on('serviceworker', () => (allowed = false))
    expect(await helper.install()).toBe('unavailable')
  })
  it.each([
    ['an install', (helper: BrocrewHelper) => helper.install(), {}],
    ['a Turn on after a restart', (helper: BrocrewHelper) => helper.turnOn(), { off: true }],
  ])('a slow disk copy still lets Chrome load the helper, %s', async (_, start, opts) => {
    const { helper } = setup(opts)
    const mkdtemp = fs.mkdtempSync
    let stalls = 0
    // The disk blocks longer than the whole budget, as one did on a busy hosted Windows runner.
    const stall = vi.spyOn(fs, 'mkdtempSync').mockImplementation(((
      ...args: Parameters<typeof fs.mkdtempSync>
    ) => {
      stalls++
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400)
      return mkdtemp(...args)
    }) as typeof fs.mkdtempSync)
    try {
      expect(await start(helper)).toBe('ready')
    } finally {
      stall.mockRestore()
    }
    expect(stalls).toBe(1)
    expect(await helper.place(7, MARKER)).toEqual({ created: true, windowId: 7 })
  })
})

describe('placing a tab with the helper', () => {
  it('asks the live worker for an inactive tab in the requested window', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    expect(await helper.place(7, MARKER)).toEqual({ created: true, windowId: 7 })
    expect(fixture.workers[0].created).toEqual([{ windowId: 7, url: MARKER, active: false }])
  })
  it('wakes a worker that slept for five minutes, while Chrome says the helper is on', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    fixture.sleep()
    const loads = () => methods(fixture).filter((m) => m === 'Extensions.loadUnpacked').length
    expect(loads()).toBe(1)
    expect(await helper.place(7, MARKER)).toEqual({ created: true, windowId: 7 })
    expect(loads()).toBe(2)
    expect(fixture.detached).toBe(fixture.sessions)
  })
  it('notices an off switch made in chrome://extensions when the worker stops, and remembers it', async () => {
    const { fixture, helper, installed, remembered } = setup()
    await installed()
    fixture.installed = false
    fixture.sleep()
    await settle()
    expect(helper.state).toBe('off')
    expect(remembered.off).toBe(true)
    expect(await helper.place(7, MARKER)).toEqual({ created: false, helper: 'off' })
    expect(methods(fixture).filter((m) => m === 'Extensions.loadUnpacked')).toHaveLength(1)
  })
  it('starts a helper whose process ended, instead of waiting for it', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    fixture.crash()
    expect(await helper.place(7, MARKER, AbortSignal.timeout(1_000))).toEqual({
      created: true,
      windowId: 7,
    })
    expect(methods(fixture).filter((m) => m === 'Extensions.loadUnpacked')).toHaveLength(2)
  })
  it('never reloads a helper the person turned off while it slept, and remembers off', async () => {
    const { fixture, helper, installed, remembered } = setup()
    await installed()
    // It slept while still on; the person switches it off later, so only the next tab finds out.
    fixture.sleep()
    await settle()
    expect(remembered.off).toBe(false)
    fixture.installed = false
    expect(await helper.place(7, MARKER)).toEqual({ created: false, helper: 'off' })
    expect(methods(fixture).filter((m) => m === 'Extensions.loadUnpacked')).toHaveLength(1)
    expect(helper.state).toBe('off')
    expect(remembered.off).toBe(true)
  })
  it('never reloads when Chrome cannot say whether the helper is on', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    fixture.sleep()
    fixture.getExtensionsMissing = true
    expect(await helper.place(7, MARKER)).toEqual({
      created: false,
      helper: 'unavailable',
    })
    expect(methods(fixture).filter((m) => m === 'Extensions.loadUnpacked')).toHaveLength(1)
  })
  it('works again when the person switches it back on in chrome://extensions in the same session', async () => {
    const { fixture, helper, installed, remembered } = setup()
    await installed()
    fixture.sleep()
    fixture.installed = false
    expect(await helper.place(7, MARKER)).toEqual({ created: false, helper: 'off' })
    fixture.installed = true
    expect(await helper.place(7, MARKER)).toEqual({ created: true, windowId: 7 })
    expect(helper.state).toBe('ready')
    expect(remembered.off).toBe(false)
  })
  it('a Turn on that Chrome refuses leaves the request for the next launch', async () => {
    const { fixture, helper, remembered } = setup({ off: true })
    fixture.loadFails = true
    expect(await helper.turnOn()).toBe('unavailable')
    // Nothing recorded: the caller's "turning on" stays until a helper answers.
    expect(remembered.calls).toEqual([])
  })
  it('a Turn on installs fresh over a disabled copy Chrome still lists', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    fixture.installed = false
    fixture.sleep()
    // Uninstall clears it; the fixture's next load enables it again.
    expect(await helper.turnOn()).toBe('ready')
  })
  it('after a restart it stays off until the person presses Turn on, which installs it fresh', async () => {
    const { fixture, helper, remembered } = setup({ off: true })
    expect(await helper.install()).toBe('off')
    // Chrome dropped it at start, so chrome://extensions has nothing to switch on.
    expect(await helper.place(7, MARKER)).toEqual({ created: false, helper: 'off' })
    expect(methods(fixture)).not.toContain('Extensions.loadUnpacked')
    expect(await helper.turnOn()).toBe('ready')
    expect(remembered.off).toBe(false)
    expect(methods(fixture).indexOf('Extensions.uninstall')).toBeLessThan(
      methods(fixture).indexOf('Extensions.loadUnpacked'),
    )
    expect(await helper.place(7, MARKER)).toEqual({ created: true, windowId: 7 })
  })
  it('a refusal from Chrome means nothing was created', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    fixture.refuse = true
    expect(await helper.place(7, MARKER)).toEqual({ created: false, helper: 'refused' })
  })
  it('an evaluation that fails or never answers after dispatch is uncertain and throws', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    const placeTab = ['place-tab', { windowId: 7, url: MARKER }]
    fixture.evaluateFails = true
    await expect(helper.place(7, MARKER)).rejects.toThrow()
    expect(fixture.evaluated.at(-1)).toEqual(placeTab)
    fixture.evaluateFails = false
    fixture.evaluateHangs = true
    const dispatched = fixture.evaluated.length
    const placing = helper.place(7, MARKER)
    await vi.waitFor(() => expect(fixture.evaluated.slice(dispatched)).toEqual([placeTab]))
    fixture.emit('close')
    await expect(placing).rejects.toThrow('closed')
  })
  it('keeps a late refusal observable after the caller cancels a dispatched evaluation', async () => {
    const { fixture, helper, installed } = setup()
    await installed()
    const reply = Promise.withResolvers<unknown>()
    const evaluate = vi.spyOn(fixture.workers[0], 'evaluate').mockReturnValue(reply.promise)
    const request = new AbortController()
    const placing = helper.place(7, MARKER, request.signal)
    await vi.waitFor(() => expect(evaluate).toHaveBeenCalledOnce())
    request.abort()
    reply.resolve({ ok: false, created: false })
    await expect(placing).resolves.toEqual({ created: false, helper: 'refused' })
  })
  it('dispatches nothing once the profile changes or extensions are turned off', async () => {
    let allowed = true
    const { fixture, helper, installed } = setup({ allowed: () => allowed })
    await installed()
    allowed = false
    const before = fixture.evaluated.length
    expect(await helper.place(7, MARKER)).toEqual({
      created: false,
      helper: 'unavailable',
    })
    expect(fixture.evaluated).toHaveLength(before)
  })
})

describe('blocked sites', () => {
  const held = (fixture: Fixture) => fixture.rules.flatMap((rule) => rule.condition.requestDomains)
  it('gives Chrome the list as it stands, and asks nothing while there is none', async () => {
    const { helper, fixture, installed } = setup()
    await installed()
    const before = fixture.sent.length
    expect(await helper.block(() => [])).toBeUndefined()
    expect(fixture.sent).toHaveLength(before)
    expect(await helper.block(() => ['blocked.example'])).toBeUndefined()
    expect(fixture.rules).toEqual([
      {
        id: 1,
        action: { type: 'block' },
        condition: {
          requestDomains: ['blocked.example'],
          resourceTypes: ['main_frame', 'sub_frame', 'object'],
        },
      },
    ])
    const jobs = fixture.evaluated.length
    expect(await helper.block(() => ['blocked.example'])).toBeUndefined()
    expect(fixture.evaluated, 'an unchanged list is not sent again').toHaveLength(jobs)
    expect(await helper.block(() => [])).toBeUndefined()
    expect(fixture.rules).toEqual([])
  })
  it('waits for the helper that is still starting, and wakes a sleeping one', async () => {
    const { helper, fixture } = setup()
    fixture.workerDelayMs = 30
    void helper.install()
    expect(await helper.block(() => ['blocked.example'])).toBeUndefined()
    fixture.sleep()
    expect(await helper.block(() => ['blocked.example', 'another.example'])).toBeUndefined()
    expect(held(fixture)).toEqual(['blocked.example', 'another.example'])
  })
  it('says so when the person switched the helper off, also while its worker slept', async () => {
    const { helper, fixture, installed, remembered } = setup()
    await installed()
    await helper.block(() => ['blocked.example'])
    fixture.sleep()
    fixture.installed = false
    expect(await helper.block(() => ['blocked.example'])).toBe('off')
    expect(remembered.off).toBe(true)
    expect(await helper.block(() => []), 'nothing to block, nothing to miss').toBeUndefined()
  })
  it('takes away what listed sites keep to answer without the network, as soon as a page is there', async () => {
    const { helper, fixture, installed } = setup()
    await installed()
    const own = `chrome-extension://${HELPER_ID}/`
    const sites = ['https://blocked.example/', 'https://mail.blocked.example/box/']
    fixture.siteWorkers = [own, ...sites, 'https://notblocked.example/']
    expect(await helper.block(() => ['blocked.example'])).toBeUndefined()
    expect(fixture.siteWorkers, 'without a page nothing can open').toHaveLength(4)
    fixture.pageOpen = true
    expect(await helper.block(() => ['blocked.example'])).toBeUndefined()
    expect(fixture.siteWorkers).toEqual([own, 'https://notblocked.example/'])
  })
  it('takes away again what a listed site left while the helper was off', async () => {
    const { helper, fixture, installed } = setup()
    await installed()
    fixture.pageOpen = true
    const leave = () => (fixture.siteWorkers = ['https://blocked.example/'])
    leave()
    await helper.block(() => ['blocked.example'])
    expect(fixture.siteWorkers).toEqual([])
    // Off and on in Chrome's own page.
    fixture.installed = false
    expect(await helper.block(() => ['blocked.example'])).toBe('off')
    leave()
    fixture.installed = true
    await helper.block(() => ['blocked.example'])
    expect(fixture.siteWorkers).toEqual([])
    // On again from Settings, before anything noticed it was off.
    leave()
    await helper.turnOn()
    await helper.block(() => ['blocked.example'])
    expect(fixture.siteWorkers).toEqual([])
  })
  it('sets the list again after a fresh install, which took the old one with it', async () => {
    const { helper, fixture, installed } = setup()
    await installed()
    await helper.block(() => ['blocked.example'])
    await helper.turnOn()
    expect(held(fixture)).toEqual([])
    expect(await helper.block(() => ['blocked.example'])).toBeUndefined()
    expect(held(fixture)).toEqual(['blocked.example'])
  })
  it.each([
    ['cannot be loaded', (fixture: Fixture) => (fixture.loadFails = true)],
    ['does not take the list', (fixture: Fixture) => (fixture.evaluateFails = true)],
  ])('says so when the helper %s, and ends with the call that asked', async (_what, breaks) => {
    const { helper, fixture } = setup()
    breaks(fixture)
    await helper.install()
    expect(await helper.block(() => ['blocked.example'])).toBe('unavailable')
    const stop = new AbortController()
    stop.abort(new Error('the call ended'))
    await expect(helper.block(() => ['blocked.example'], stop.signal)).rejects.toThrow(
      'the call ended',
    )
  })
})
