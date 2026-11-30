import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { uiFixture } from './plugin-ui-fixtures'
import type { PluginUiPeer } from '../src/main/plugins/ui/rpc'
import { PLUGIN_UI_RPC, PLUGIN_UI_CHANNEL, PLUGIN_UI_LIMITS } from '../src/shared/plugin-ui'
import { registerPluginSettings, type PluginSettingsController } from '../src/main/plugins/settings'

const fake = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  let nextId = 1
  /** While set, every page load waits for it: a renderer that has not started yet. */
  const starting: { renderer: Promise<void> | null } = { renderer: null }
  class Contents extends EventEmitter {
    id = nextId++
    url = ''
    destroyed = false
    navigationStarted = false
    mainFrame = { url: '', send: vi.fn() }
    openWindow: () => { action: string } = () => ({ action: 'allow' })
    constructor(readonly preferences: Record<string, unknown>) {
      super()
    }
    isDestroyed() {
      return this.destroyed
    }
    getURL() {
      return this.url
    }
    async loadURL(url: string) {
      const isolated = this.preferences.session as Session
      if (isolated.request(url, 'GET', 'mainFrame', this.id))
        throw new Error('fictional canceled request')
      this.navigationStarted = true
      this.emit('did-start-navigation', { url })
      if (starting.renderer) await starting.renderer
      if (this.destroyed) throw new Error('fictional load ended by a closed view')
      this.url = url
      this.mainFrame.url = url
      this.emit('did-navigate', {}, url)
    }
    setWindowOpenHandler(callback: () => { action: string }) {
      this.openWindow = callback
    }
    close = vi.fn(() => {
      this.destroyed = true
      this.emit('destroyed')
    })
  }
  class Session extends EventEmitter {
    constructor(
      readonly partition: string,
      readonly options: { cache: boolean },
    ) {
      super()
    }
    before: (details: object, answer: (result: { cancel: boolean }) => void) => void = () => {}
    protocol = { handle: vi.fn(), unhandle: vi.fn() }
    webRequest = {
      onBeforeRequest: (callback: Session['before']) => {
        this.before = callback
      },
    }
    setPermissionCheckHandler = vi.fn()
    setPermissionRequestHandler = vi.fn()
    setDevicePermissionHandler = vi.fn()
    clearStorageData = vi.fn(async () => {})
    clearCache = vi.fn(async () => {})
    closeAllConnections = vi.fn(async () => {})
    request(url: string, method: string, resourceType: string, webContentsId: number) {
      let cancel = false
      this.before({ url, method, resourceType, webContentsId }, (result) => {
        cancel = result.cancel
      })
      return cancel
    }
  }
  const sessions: Session[] = [],
    contents: Contents[] = []
  const ipc = { handle: vi.fn(), removeHandler: vi.fn() }
  return {
    sessions,
    contents,
    ipc,
    starting,
    exports: {
      ipcMain: ipc,
      session: {
        fromPartition: vi.fn((partition: string, options: { cache: boolean }) => {
          const created = new Session(partition, options)
          sessions.push(created)
          return created
        }),
      },
      WebContentsView: class {
        webContents: Contents
        setBounds = vi.fn()
        constructor(options: { webPreferences: Record<string, unknown> }) {
          this.webContents = new Contents(options.webPreferences)
          contents.push(this.webContents)
        }
      },
    },
  }
})
vi.mock('electron', () => fake.exports)
import { installPluginUiRpc, openPluginConfigurationView } from '../src/main/plugins/ui/host'
import { guardedAppIpc } from '../src/main/app-ipc'
const owned: Awaited<ReturnType<typeof openPluginConfigurationView>>[] = []
afterEach(async () => {
  for (const view of owned.splice(0)) await view.close()
  vi.clearAllMocks()
})
async function host(overrideRead?: PluginUiPeer['read'], signal?: AbortSignal) {
  const { verified, binding } = uiFixture(),
    read = overrideRead ?? vi.fn(async () => ({ loaves: 2 })),
    proposePeer = vi.fn(async () => ({ resources: [] })),
    detached = vi.fn()
  let valid = true,
    invalidate = () => {}
  const view = await openPluginConfigurationView({
    verified,
    binding,
    peer: { read, subscribe: async () => () => {}, proposeConfig: proposePeer },
    current: () => valid,
    onInvalidate: (revoke) => {
      invalidate = revoke
      return () => {}
    },
    propose: () => {},
    detached,
    signal,
  })
  owned.push(view)
  return {
    view,
    read,
    proposePeer,
    detached,
    contents: fake.contents.at(-1)!,
    session: fake.sessions.at(-1)!,
    invalidate: () => {
      valid = false
      invalidate()
    },
  }
}
function handler() {
  installPluginUiRpc(fake.ipc)
  return fake.ipc.handle.mock.calls.find((call) => call[0] === PLUGIN_UI_RPC)![1]
}
describe('the actual isolated host wiring', () => {
  it('uses a unique memory partition and hardened WebContentsView with the fixed host preload', async () => {
    const a = await host(),
      b = await host()
    expect(a.view.origin).not.toBe(b.view.origin)
    expect(a.session).not.toBe(b.session)
    expect(fake.exports.session.fromPartition.mock.calls[0]![0]).not.toContain('persist:')
    expect(a.contents.preferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      devTools: false,
    })
    expect(a.contents.preferences.preload).toMatch(/preload[/\\]plugin-ui\.js$/)
    expect(a.session.setPermissionCheckHandler.mock.calls[0]![0]()).toBe(false)
    const answer = vi.fn()
    a.session.setPermissionRequestHandler.mock.calls[0]![0](null, 'camera', answer)
    expect(answer).toHaveBeenCalledWith(false)
  })
  it('accepts only its current main-frame sender, origin, document generation and live binding', async () => {
    const f = await host(),
      call = handler(),
      generation = String(f.contents.preferences.additionalArguments).split('=')[1]
    const packet = {
      channel: PLUGIN_UI_CHANNEL,
      method: 'read',
      requestId: 'one',
      payload: {},
      configRevision: 0,
    }
    const event = { sender: f.contents, senderFrame: f.contents.mainFrame }
    expect(await call(event, { generation, packet })).toEqual({ ok: true, data: { loaves: 2 } })
    packet.method = 'proposeConfig'
    packet.payload = { loaves: 1 }
    for (const senderFrame of [null, { ...f.contents.mainFrame }])
      expect(await call({ ...event, senderFrame }, { generation, packet })).toMatchObject({
        ok: false,
      })
    expect(await call(event, { generation: 'stale', packet })).toMatchObject({ ok: false })
    expect(await call(event, { generation, packet, extra: true })).toMatchObject({ ok: false })
    f.contents.mainFrame.url = 'https://example.invalid/'
    expect(await call(event, { generation, packet })).toMatchObject({ ok: false })
    expect(f.read).toHaveBeenCalledTimes(1)
    expect(f.proposePeer).not.toHaveBeenCalled()
    f.invalidate()
    expect(await call(event, { generation, packet })).toMatchObject({ ok: false })
  })
  it('returns a paced successful refresh through the registered main handler after Apply', async () => {
    vi.useFakeTimers()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    try {
      const f = await host(),
        call = handler()
      const generation = String(f.contents.preferences.additionalArguments).split('=')[1]
      const event = { sender: f.contents, senderFrame: f.contents.mainFrame }
      const request = (method: string, requestId: string, payload: unknown) =>
        call(event, {
          generation,
          packet: { channel: PLUGIN_UI_CHANNEL, method, requestId, payload, configRevision: 0 },
        })
      expect(await request('read', 'before', {})).toEqual({ ok: true, data: { loaves: 2 } })
      expect(await request('proposeConfig', 'apply', { loaves: 3 })).toEqual({
        ok: true,
        data: { proposed: true },
      })
      const refreshed = request('read', 'after', {})
      await vi.advanceTimersByTimeAsync(0)
      expect(f.read).toHaveBeenCalledOnce()
      clock.mockReturnValue(1000)
      await vi.advanceTimersByTimeAsync(1000)
      expect(await refreshed).toEqual({ ok: true, data: { loaves: 2 } })
    } finally {
      clock.mockRestore()
      vi.useRealTimers()
    }
  })
  it('denies other sessions/packages, remote/file/child network and every later main-frame request', async () => {
    const f = await host(),
      url = f.contents.url
    expect(
      f.session.request(url.replace('index.html', 'app.js'), 'GET', 'script', f.contents.id),
    ).toBe(false)
    for (const [target, method, type, id] of [
      [url, 'POST', 'xhr', f.contents.id],
      [url, 'GET', 'subFrame', f.contents.id],
      [url, 'GET', 'script', -1],
      ['https://example.invalid/', 'GET', 'script', f.contents.id],
      ['file:///fictional', 'GET', 'other', f.contents.id],
    ] as const)
      expect(f.session.request(target, method, type, id)).toBe(true)
    expect(f.session.request(url, 'GET', 'mainFrame', f.contents.id)).toBe(true)
    expect(f.contents.isDestroyed()).toBe(true)
  })
  it.each([
    'will-frame-navigate',
    'will-redirect',
    'will-attach-webview',
    'render-process-gone',
    'did-navigate-in-page',
  ])('revokes and clears the private session on %s', async (event) => {
    const f = await host(),
      preventDefault = vi.fn()
    f.contents.emit(event, { preventDefault })
    expect(f.contents.isDestroyed()).toBe(true)
    await f.view.close()
    expect(f.contents.isDestroyed()).toBe(true)
    expect(f.detached).toHaveBeenCalledOnce()
    expect(f.session.clearStorageData).toHaveBeenCalledOnce()
    expect(f.session.clearCache).toHaveBeenCalledOnce()
    expect(f.session.protocol.unhandle).toHaveBeenCalledWith('brocrew-plugin')
    if (event.startsWith('will-')) expect(preventDefault).toHaveBeenCalledOnce()
  })
  it('denies window.open and download, and invalidation tears down exactly once', async () => {
    const f = await host()
    expect(f.contents.openWindow()).toEqual({ action: 'deny' })
    expect(f.contents.isDestroyed()).toBe(true)
    await f.view.close()
    expect(f.detached).toHaveBeenCalledOnce()
    const other = await host(),
      event = { preventDefault: vi.fn() }
    other.session.emit('will-download', event)
    expect(other.contents.isDestroyed()).toBe(true)
    await other.view.close()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    const last = await host()
    last.invalidate()
    expect(last.contents.isDestroyed()).toBe(true)
    await last.view.close()
    expect(last.detached).toHaveBeenCalledOnce()
  })
  it('returns the actual peer error message through the plugin IPC reply', async () => {
    const f = await host(async () => {
      throw new Error('Fictional package read failed.')
    })
    const generation = String(f.contents.preferences.additionalArguments).split('=')[1]
    expect(
      await handler()(
        { sender: f.contents, senderFrame: f.contents.mainFrame },
        {
          generation,
          packet: {
            channel: PLUGIN_UI_CHANNEL,
            method: 'read',
            requestId: 'read-error',
            payload: {},
            configRevision: 0,
          },
        },
      ),
    ).toEqual({ ok: false, error: 'Fictional package read failed.' })
  })
  it('rechecks the actual document after a peer await before replying', async () => {
    let changeDocument = () => {}
    const f = await host(async () => {
      changeDocument()
      return { loaves: 2 }
    })
    changeDocument = () => {
      f.contents.mainFrame.url = 'https://example.invalid/replaced'
    }
    const generation = String(f.contents.preferences.additionalArguments).split('=')[1]
    const result = await handler()(
      { sender: f.contents, senderFrame: f.contents.mainFrame },
      {
        generation,
        packet: {
          channel: PLUGIN_UI_CHANNEL,
          method: 'read',
          requestId: 'changed',
          payload: {},
          configRevision: 0,
        },
      },
    )
    expect(result).toEqual({ ok: false, error: 'Plugin unavailable. Try again.' })
  })
  it('closing the host aborts its pending peer call before any late result', async () => {
    let signal: AbortSignal | undefined
    let release: () => void = () => {
      throw new Error('fictional peer not called')
    }
    const f = await host((_payload, _revision, _binding, seen) => {
      signal = seen
      return new Promise((resolve) => {
        release = () => resolve({ late: 'fictional-private-value' })
      })
    })
    const generation = String(f.contents.preferences.additionalArguments).split('=')[1]
    const call = handler()
    const pending = call(
      { sender: f.contents, senderFrame: f.contents.mainFrame },
      {
        generation,
        packet: {
          channel: PLUGIN_UI_CHANNEL,
          method: 'read',
          requestId: 'pending',
          payload: {},
          configRevision: 0,
        },
      },
    )
    await vi.waitFor(() => expect(signal?.aborted).toBe(false))
    await f.view.close()
    const abortedBeforeResult = signal?.aborted
    release()
    expect(await pending).toEqual({ ok: false, error: 'Plugin unavailable. Try again.' })
    expect(abortedBeforeResult).toBe(true)
  })
  it('does not report closed until Electron confirms destruction', async () => {
    const f = await host()
    f.contents.close.mockImplementation(() => {})
    let completed = false
    const closing = f.view.close().then(() => {
      completed = true
    })
    await Promise.resolve()
    expect(completed).toBe(false)
    expect(f.session.clearStorageData).not.toHaveBeenCalled()
    f.contents.destroyed = true
    f.contents.emit('destroyed')
    await closing
    expect(completed).toBe(true)
    expect(f.session.clearStorageData).toHaveBeenCalledOnce()
  })
  it('the central app registrar forwards unregistered contents in a plugin session', async () => {
    const f = await host(),
      backend = { handle: vi.fn(), removeHandler: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
      appHandler = vi.fn()
    guardedAppIpc(backend).handle('app:future-fictional-handler', appHandler)
    const call = backend.handle.mock.calls[0]![1]
    const unregistered = { session: f.session, getURL: () => 'about:blank' }
    expect(() => call({ sender: unregistered })).not.toThrow()
    expect(appHandler).toHaveBeenCalledOnce()
    expect(() => call({ sender: { session: {}, getURL: () => 'about:blank' } })).not.toThrow()
    expect(appHandler).toHaveBeenCalledTimes(2)
  })
  it('forwards synchronous app reads from plugin contents and removes the wrapped listener', async () => {
    const f = await host()
    const backend = {
      handle: vi.fn(),
      removeHandler: vi.fn(),
      on: vi.fn(),
      removeListener: vi.fn(),
    }
    const app = guardedAppIpc(backend)
    const listener = vi.fn((event: { returnValue?: unknown }) => {
      event.returnValue = { css: 'cached theme' }
    })
    app.on('themes:first-paint', listener)
    const forward = backend.on.mock.calls[0]![1]
    for (const sender of [f.contents, { session: f.session, getURL: () => 'about:blank' }]) {
      const event = { sender, returnValue: undefined }
      forward(event)
      expect(event.returnValue).toEqual({ css: 'cached theme' })
    }
    expect(listener).toHaveBeenCalledTimes(2)
    const event = { sender: { session: {}, getURL: () => 'file:///fictional/index.html' } }
    forward(event)
    expect(event).toHaveProperty('returnValue', { css: 'cached theme' })
    expect(listener).toHaveBeenCalledTimes(3)
    app.removeListener('themes:first-paint', listener)
    expect(backend.removeListener).toHaveBeenCalledExactlyOnceWith('themes:first-paint', forward)
    await f.view.close()
  })
  it('removes repeated synchronous listeners one at a time, in registration order from last', () => {
    const backend = {
      handle: vi.fn(),
      removeHandler: vi.fn(),
      on: vi.fn(),
      removeListener: vi.fn(),
    }
    const app = guardedAppIpc(backend)
    const listener = vi.fn()
    app.on('app:fictional-cache', listener)
    app.on('app:fictional-cache', listener)
    const [first, last] = backend.on.mock.calls.map((call) => call[1])
    app.removeListener('app:fictional-cache', listener)
    app.removeListener('app:fictional-cache', listener)
    app.removeListener('app:fictional-cache', listener)
    expect(backend.removeListener.mock.calls).toEqual([
      ['app:fictional-cache', last],
      ['app:fictional-cache', first],
    ])
  })
  it('every existing app invocation forwards plugin senders to its handler', async () => {
    const f = await host(),
      backend = { handle: vi.fn(), removeHandler: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
      appHandler = vi.fn(() => 'private app data')
    guardedAppIpc(backend).handle('app:fictional', appHandler)
    const call = backend.handle.mock.calls[0]![1]
    expect(call({ sender: f.contents })).toBe('private app data')
    expect(appHandler).toHaveBeenCalledOnce()
    await f.view.close()
    expect(call({ sender: { session: {}, getURL: () => 'about:blank' } })).toBe('private app data')
    expect(appHandler).toHaveBeenCalledTimes(2)
  })
})

describe('a plugin view whose renderer is slow to start', () => {
  afterEach(() => {
    fake.starting.renderer = null
    vi.useRealTimers()
  })
  it('opens once the page loads, however long its renderer takes to start, and says how long', async () => {
    vi.useFakeTimers()
    let started!: () => void
    fake.starting.renderer = new Promise<void>((resolve) => (started = resolve))
    const opening = host()
    let settled = false
    void opening.then(
      () => (settled = true),
      () => (settled = true),
    )
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBe(false)
    started()
    const { view, contents } = await opening
    expect(contents.getURL()).toBe(view.origin + '/ui/index.html')
    expect(view.load.lastEvent).toBe('did-navigate')
    expect(view.load.ms).toBeGreaterThanOrEqual(0)
  })
  it('ends the load when the person closes the screen, and closes the view', async () => {
    fake.starting.renderer = new Promise<void>(() => {})
    const closing = new AbortController()
    const opening = host(undefined, closing.signal)
    await vi.waitFor(() => expect(fake.contents.at(-1)?.navigationStarted).toBe(true))
    closing.abort()
    await expect(opening).rejects.toMatchObject({
      step: 'closed',
      load: { lastEvent: 'did-start-navigation' },
    })
    expect(fake.contents.at(-1)!.isDestroyed()).toBe(true)
  })
  it('ends the load when its renderer goes away', async () => {
    fake.starting.renderer = new Promise<void>(() => {})
    const opening = host()
    await vi.waitFor(() => expect(fake.contents.at(-1)?.navigationStarted).toBe(true))
    fake.contents.at(-1)!.emit('render-process-gone')
    await expect(opening).rejects.toMatchObject({ step: 'renderer-gone' })
    expect(fake.contents.at(-1)!.isDestroyed()).toBe(true)
  })
})

describe('uninstalling a plugin whose page Electron never destroys', () => {
  afterEach(() => vi.useRealTimers())
  /** The real Settings handler and page host, with the plugin's page open and unable to die. */
  async function stuck(removalFails: boolean) {
    const { verified, binding } = uiFixture(),
      id = binding.pluginId,
      read = vi.fn(async () => ({ loaves: 2 }))
    let installed = true
    const uninstall = vi.fn(async () => {
      if (removalFails) throw new Error('fictional removal failure')
      installed = false
      return { data: 'deleted' as const, notice: 'Check the fictional phone.' }
    })
    const controller: PluginSettingsController = {
      catalogue: async () => [
        { id, name: 'Fictional', installed, state: installed ? 'Running' : 'Available' },
      ],
      install: async () => {},
      uninstall,
      screen: async () => ({
        verified,
        binding,
        peer: { read, subscribe: async () => () => {}, proposeConfig: async () => ({}) },
        current: () => true,
        onInvalidate: () => () => {},
        propose: () => {},
      }),
    }
    const frame = {},
      removeChildView = vi.fn()
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      getContentBounds: () => ({ width: 900, height: 700 }),
      webContents: Object.assign(new EventEmitter(), { mainFrame: frame, send: vi.fn() }),
      contentView: { addChildView: vi.fn(), removeChildView },
    })
    const handle = vi.fn()
    registerPluginSettings({ handle }, () => window as never, controller)
    const ask = (input: object) =>
      handle.mock.calls[0]![1]({ sender: window.webContents, senderFrame: frame }, input)
    const bounds = { x: 0, y: 0, width: 800, height: 600 }
    const screenId = '00000000-0000-4000-8000-000000000001'
    expect(await ask({ kind: 'configure', id, screenId, bounds })).toEqual({ ok: true })
    const contents = fake.contents.at(-1)!,
      session = fake.sessions.at(-1)!,
      call = handler(),
      generation = String(contents.preferences.additionalArguments).split('=')[1]
    const page = (method: string, requestId: string) =>
      call(
        { sender: contents, senderFrame: contents.mainFrame },
        {
          generation,
          packet: {
            channel: PLUGIN_UI_CHANNEL,
            method,
            requestId,
            payload: method === 'read' ? {} : { loaves: 1 },
            configRevision: 0,
          },
        },
      )
    expect(await page('read', 'while-open')).toEqual({ ok: true, data: { loaves: 2 } })
    contents.close.mockImplementation(() => {})
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers()
    /** Nothing the leftover page asks reaches the plugin, and it can load nothing. */
    const expectCutOff = async () => {
      expect(contents.isDestroyed()).toBe(false)
      for (const method of ['read', 'proposeConfig'])
        expect(await page(method, `after-${method}`)).toMatchObject({ ok: false })
      expect(read).toHaveBeenCalledOnce()
      expect(session.request(contents.getURL(), 'GET', 'script', contents.id)).toBe(true)
      expect(removeChildView).toHaveBeenCalled()
    }
    const settle = async (input: object) => {
      const answer = ask(input)
      await vi.advanceTimersByTimeAsync(PLUGIN_UI_LIMITS.timeout - 1)
      // The page is already cut off while the close is still waiting for Electron.
      await expectCutOff()
      await vi.advanceTimersByTimeAsync(1)
      return answer
    }
    return { id, ask, settle, uninstall, warned, expectCutOff }
  }
  it.each(['after Cancel could not close it', 'while it is still open'])(
    'removes the plugin, keeps the removal notes and logs the close %s',
    async (when) => {
      const f = await stuck(false)
      if (when.startsWith('after'))
        expect(await f.settle({ kind: 'close' })).toMatchObject({ ok: false })
      expect(await f.settle({ kind: 'uninstall', id: f.id })).toEqual({
        ok: true,
        cards: [{ id: f.id, name: 'Fictional', installed: false, state: 'Available' }],
        removal: { data: 'deleted', notice: 'Check the fictional phone.' },
      })
      expect(f.uninstall).toHaveBeenCalledExactlyOnceWith(f.id)
      expect(f.warned).toHaveBeenCalledWith(
        `[plugins] uninstall of ${f.id}: a plugin page did not close`,
        expect.any(Error),
      )
      await f.expectCutOff()
      f.warned.mockRestore()
    },
  )
  it('still reports a removal that fails, and the plugin stays listed', async () => {
    const f = await stuck(true)
    expect(await f.settle({ kind: 'close' })).toMatchObject({ ok: false })
    expect(await f.settle({ kind: 'uninstall', id: f.id })).toEqual({
      ok: false,
      error: 'Plugin unavailable. Try again.',
    })
    expect(f.uninstall).toHaveBeenCalledExactlyOnceWith(f.id)
    expect(await f.ask({ kind: 'status' })).toMatchObject({
      ok: true,
      cards: [{ id: f.id, installed: true }],
    })
    await f.expectCutOff()
    f.warned.mockRestore()
  })
})
