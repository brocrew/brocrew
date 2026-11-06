import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, join, relative } from 'node:path'
import ts from 'typescript'
import { genericUiFixture } from './plugin-ui-fixtures'
import type { PluginPageTools } from '../src/main/plugins/ui/tool-rpc'
import { PLUGIN_UI_RPC } from '../src/shared/plugin-ui'
import { PLUGIN_PAGE_CHANNEL } from '../src/shared/plugin-page'
import type { PluginJsonObject, PluginToolCallResult } from '../src/shared/plugin-contract'
import { McpError } from '@modelcontextprotocol/sdk/types.js'

const fake = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  let nextId = 1
  class Contents extends EventEmitter {
    id = nextId++
    url = ''
    destroyed = false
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
async function host(overrideRead?: ConstructorParameters<typeof PluginPageTools>[0]['callTool']) {
  const { verified, binding } = genericUiFixture(),
    read = vi.fn(
      overrideRead ??
        (async () => ({
          status: 'result' as const,
          result: { content: [], structuredContent: { loaves: 2 } },
        })),
    ),
    detached = vi.fn()
  let valid = true,
    invalidate = () => {}
  const view = await openPluginConfigurationView({
    verified,
    binding,
    tools: { current: () => valid, callTool: read },
    current: () => valid,
    onInvalidate: (revoke) => {
      invalidate = revoke
      return () => {}
    },
    detached,
  })
  owned.push(view)
  return {
    view,
    read,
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
  it.each([-32000, -32001, -32602])(
    'keeps protocol error %s lossless through the native page handler and valid isError results intact',
    async (code) => {
      const { verified, binding } = genericUiFixture()
      const data = { field: 'collection', choices: ['fictional-drafts'] }
      const failure = new McpError(code, 'Select a fictional collection', data)
      const callTool = vi.fn(async (): Promise<PluginToolCallResult> => {
        throw failure
      })
      const view = await openPluginConfigurationView({
        verified,
        binding,
        current: () => true,
        onInvalidate: () => () => {},
        tools: { current: () => true, callTool },
      })
      owned.push(view)
      const contents = fake.contents.at(-1)!
      const generation = String(contents.preferences.additionalArguments).split('=')[1]
      const event = { sender: contents, senderFrame: contents.mainFrame }
      const call = handler()
      const packet = {
        channel: PLUGIN_PAGE_CHANNEL,
        requestId: 'save',
        method: 'callTool',
        params: { tool: 'notes_save', arguments: { collection: 'fictional-drafts' } },
      }
      const answer = await call(event, structuredClone({ generation, packet }))
      expect(structuredClone(answer)).toEqual({
        ok: true,
        data: { status: 'protocol-error', error: { code, message: failure.message, data } },
      })
      expect(JSON.parse(JSON.stringify(answer))).toEqual(answer)
      const toolError: PluginToolCallResult = {
        status: 'result',
        result: {
          content: [{ type: 'text', text: 'Fictional note could not be saved' }],
          isError: true,
          structuredContent: { retry: true },
        },
      }
      callTool.mockResolvedValue(toolError)
      expect(
        await call(
          event,
          structuredClone({ generation, packet: { ...packet, requestId: 'retry' } }),
        ),
      ).toEqual({ ok: true, data: toolError })
    },
  )
  it('routes a generic native page through the same tools and cancels its pending call on detach', async () => {
    const { verified, binding } = genericUiFixture()
    const result: PluginToolCallResult = {
      status: 'result',
      result: {
        content: [{ type: 'text', text: 'Fictional note saved' }],
        structuredContent: { saved: true },
      },
    }
    const callTool = vi
      .fn<
        (
          tool: string,
          args: PluginJsonObject,
          requestId: string,
          signal: AbortSignal,
        ) => Promise<PluginToolCallResult>
      >()
      .mockResolvedValue(result)
    const cancelTool = vi
      .fn<(requestId: string) => Promise<{ cancelled: boolean; completed: boolean }>>()
      .mockResolvedValue({ cancelled: true, completed: false })
    let current = true,
      revoke: () => void | Promise<void> = () => {}
    const view = await openPluginConfigurationView({
      verified,
      binding,
      current: () => current,
      onInvalidate: (stop) => {
        revoke = stop
        return () => {}
      },
      tools: { current: () => current, callTool, cancelTool },
    })
    owned.push(view)
    const contents = fake.contents.at(-1)!
    const generation = String(contents.preferences.additionalArguments).split('=')[1]
    const event = { sender: contents, senderFrame: contents.mainFrame }
    const call = handler()
    const packet = {
      channel: PLUGIN_PAGE_CHANNEL,
      requestId: 'save',
      method: 'callTool',
      params: {
        tool: 'notes_save',
        arguments: { note: { title: 'Fictional guide' }, labels: ['draft'] },
      },
    }
    expect(await call(event, structuredClone({ generation, packet }))).toEqual({
      ok: true,
      data: result,
    })
    expect(callTool).toHaveBeenCalledExactlyOnceWith(
      'notes_save',
      packet.params.arguments,
      'save',
      expect.any(AbortSignal),
    )
    let finish!: (value: PluginToolCallResult) => void
    callTool.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const pending = call(
      event,
      structuredClone({ generation, packet: { ...packet, requestId: 'pending' } }),
    )
    current = false
    await revoke()
    expect(callTool.mock.calls[1]![3].aborted).toBe(true)
    expect(cancelTool).toHaveBeenCalledExactlyOnceWith('pending')
    finish(result)
    expect(await pending).toMatchObject({ ok: false })
  })
  it('mounts each Configure page with its own session and the host preload', async () => {
    const a = await host(),
      b = await host()
    expect(a.view.origin).not.toBe(b.view.origin)
    expect(a.session).not.toBe(b.session)
    expect(fake.exports.session.fromPartition.mock.calls[0]![0]).not.toContain('persist:')
    expect(a.contents.preferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    })
    expect(a.contents.preferences.preload).toMatch(/preload[/\\]plugin-ui\.js$/)
  })
  it('accepts only its current main-frame sender, origin, document generation and live binding', async () => {
    const f = await host(),
      call = handler(),
      generation = String(f.contents.preferences.additionalArguments).split('=')[1]
    const packet = {
      channel: PLUGIN_PAGE_CHANNEL,
      method: 'callTool',
      requestId: 'one',
      params: { tool: 'bakery_read', arguments: {} },
    }
    const event = { sender: f.contents, senderFrame: f.contents.mainFrame }
    expect(await call(event, { generation, packet })).toEqual({
      ok: true,
      data: { status: 'result', result: { content: [], structuredContent: { loaves: 2 } } },
    })
    packet.params.tool = 'bakery_save'
    for (const senderFrame of [null, { ...f.contents.mainFrame }])
      expect(await call({ ...event, senderFrame }, { generation, packet })).toMatchObject({
        ok: false,
      })
    expect(await call(event, { generation: 'stale', packet })).toMatchObject({ ok: false })
    expect(await call(event, { generation, packet, extra: true })).toMatchObject({ ok: false })
    f.contents.mainFrame.url = 'https://example.invalid/'
    expect(await call(event, { generation, packet })).toMatchObject({ ok: false })
    expect(f.read).toHaveBeenCalledTimes(1)
    f.invalidate()
    expect(await call(event, { generation, packet })).toMatchObject({ ok: false })
  })
  it('reads current package state after a save through the generic registered handler', async () => {
    let loaves = 2
    const f = await host(async (tool, args) => {
      if (tool === 'bakery_save') loaves = Number(args.loaves)
      return { status: 'result', result: { content: [], structuredContent: { loaves } } }
    })
    const call = handler()
    const generation = String(f.contents.preferences.additionalArguments).split('=')[1]
    const event = { sender: f.contents, senderFrame: f.contents.mainFrame }
    const request = (tool: string, requestId: string, args: PluginJsonObject = {}) =>
      call(event, {
        generation,
        packet: {
          channel: PLUGIN_PAGE_CHANNEL,
          method: 'callTool',
          requestId,
          params: { tool, arguments: args },
        },
      })
    expect(await request('bakery_read', 'before')).toMatchObject({
      ok: true,
      data: { result: { structuredContent: { loaves: 2 } } },
    })
    expect(await request('bakery_save', 'save', { loaves: 3 })).toMatchObject({ ok: true })
    expect(await request('bakery_read', 'after')).toMatchObject({
      ok: true,
      data: { result: { structuredContent: { loaves: 3 } } },
    })
    expect(f.read).toHaveBeenCalledTimes(3)
  })
  it('keeps a Configure page open during ordinary navigation, redirects and downloads', async () => {
    const f = await host()
    for (const event of [
      'will-frame-navigate',
      'will-redirect',
      'will-attach-webview',
      'did-navigate-in-page',
    ]) {
      const preventDefault = vi.fn()
      f.contents.emit(event, { preventDefault })
      expect(preventDefault).not.toHaveBeenCalled()
      expect(f.contents.isDestroyed()).toBe(false)
    }
    const event = { preventDefault: vi.fn() }
    f.session.emit('will-download', event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(f.contents.openWindow()).toEqual({ action: 'allow' })
    expect(f.contents.isDestroyed()).toBe(false)
    f.invalidate()
    await f.view.close()
    expect(f.contents.isDestroyed()).toBe(true)
    expect(f.detached).toHaveBeenCalledOnce()
  })
  it('tears down the owned view and session after the renderer exits', async () => {
    const f = await host()
    f.contents.emit('render-process-gone')
    await f.view.close()
    expect(f.contents.isDestroyed()).toBe(true)
    expect(f.detached).toHaveBeenCalledOnce()
    expect(f.session.clearStorageData).toHaveBeenCalledOnce()
    expect(f.session.protocol.unhandle).toHaveBeenCalledWith('brocrew-plugin')
  })
  it('reports session cleanup failures and still attempts every cleanup operation', async () => {
    const f = await host()
    const failure = new Error('fictional cache cleanup failure')
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      f.session.clearCache.mockRejectedValueOnce(failure)
      await f.view.close()
      expect(f.session.clearStorageData).toHaveBeenCalledOnce()
      expect(f.session.closeAllConnections).toHaveBeenCalledOnce()
      expect(f.session.protocol.unhandle).toHaveBeenCalledOnce()
      expect(report).toHaveBeenCalledWith('Plugin Configure cleanup failed:', failure)
    } finally {
      report.mockRestore()
    }
  })
  it('handles an event-driven close failure while preserving the actual error for callers', async () => {
    const f = await host()
    const failure = new Error('fictional window close failure')
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      f.contents.close.mockImplementationOnce(() => {
        throw failure
      })
      f.contents.emit('render-process-gone')
      await expect(f.view.close()).rejects.toBe(failure)
      expect(report).toHaveBeenCalledWith('Plugin Configure close failed:', failure)
      expect(f.session.clearStorageData).toHaveBeenCalledOnce()
      expect(f.session.closeAllConnections).toHaveBeenCalledOnce()
    } finally {
      owned.splice(owned.indexOf(f.view), 1)
      report.mockRestore()
    }
  })
  it('rechecks the actual document after a peer await before replying', async () => {
    let changeDocument = () => {}
    const f = await host(async () => {
      changeDocument()
      return { status: 'result', result: { content: [], structuredContent: { loaves: 2 } } }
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
          channel: PLUGIN_PAGE_CHANNEL,
          method: 'callTool',
          requestId: 'changed',
          params: { tool: 'bakery_read', arguments: {} },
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
        release = () =>
          resolve({
            status: 'result',
            result: { content: [], structuredContent: { late: 'fictional-private-value' } },
          })
      })
    })
    const generation = String(f.contents.preferences.additionalArguments).split('=')[1]
    const call = handler()
    const pending = call(
      { sender: f.contents, senderFrame: f.contents.mainFrame },
      {
        generation,
        packet: {
          channel: PLUGIN_PAGE_CHANNEL,
          method: 'callTool',
          requestId: 'pending',
          params: { tool: 'bakery_read', arguments: {} },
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
  it('unmounts without requiring a destruction receipt from Electron', async () => {
    const f = await host()
    f.contents.close.mockImplementation(() => {})
    await f.view.close()
    expect(f.contents.close).toHaveBeenCalledExactlyOnceWith({ waitForBeforeUnload: false })
    expect(f.session.clearStorageData).toHaveBeenCalledOnce()
    expect(f.detached).toHaveBeenCalledOnce()
    await f.view.close()
    expect(f.detached).toHaveBeenCalledOnce()
  })
  it('the central app registrar also refuses unregistered contents in a plugin session', async () => {
    const f = await host(),
      backend = { handle: vi.fn(), removeHandler: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
      appHandler = vi.fn()
    guardedAppIpc(backend).handle('app:future-fictional-handler', appHandler)
    const call = backend.handle.mock.calls[0]![1]
    const unregistered = { session: f.session, getURL: () => 'about:blank' }
    expect(() => call({ sender: unregistered })).toThrow('Plugin unavailable.')
    expect(appHandler).not.toHaveBeenCalled()
    expect(() => call({ sender: { session: {}, getURL: () => 'about:blank' } })).not.toThrow()
    expect(appHandler).toHaveBeenCalledOnce()
  })
  it('refuses synchronous app reads from plugin contents and removes the wrapped listener', async () => {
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
      expect(event.returnValue).toBeNull()
    }
    expect(listener).not.toHaveBeenCalled()
    const event = { sender: { session: {}, getURL: () => 'file:///fictional/index.html' } }
    forward(event)
    expect(event).toHaveProperty('returnValue', { css: 'cached theme' })
    expect(listener).toHaveBeenCalledOnce()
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
  it('keeps every main-process Electron IPC import on the central registration path', () => {
    const root = resolve(__dirname, '../src/main'),
      bypasses: string[] = []
    function walk(folder: string) {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name)
        if (entry.isDirectory()) {
          walk(path)
          continue
        }
        if (!path.endsWith('.ts')) continue
        const source = ts.createSourceFile(
          path,
          readFileSync(path, 'utf8'),
          ts.ScriptTarget.Latest,
          true,
        )
        const file = relative(root, path).replaceAll('\\', '/')
        for (const statement of source.statements) {
          if (
            !ts.isImportDeclaration(statement) ||
            !ts.isStringLiteral(statement.moduleSpecifier) ||
            statement.moduleSpecifier.text !== 'electron'
          )
            continue
          const clause = statement.importClause
          if (!clause || clause.isTypeOnly) continue
          const imports = clause.namedBindings
          if (!imports || !ts.isNamedImports(imports)) {
            bypasses.push(file)
            continue
          }
          for (const specifier of imports.elements) {
            if (
              specifier.isTypeOnly ||
              (specifier.propertyName ?? specifier.name).text !== 'ipcMain'
            )
              continue
            if (file === 'app-ipc.ts') continue
            if (file !== 'index.ts' || specifier.name.text !== 'pluginIpcMain') {
              bypasses.push(file)
              continue
            }
            function visit(node: ts.Node) {
              if (
                ts.isIdentifier(node) &&
                node.text === 'pluginIpcMain' &&
                !ts.isImportSpecifier(node.parent)
              ) {
                const parent = node.parent
                if (
                  !ts.isCallExpression(parent) ||
                  !ts.isIdentifier(parent.expression) ||
                  parent.expression.text !== 'installPluginUiRpc' ||
                  parent.arguments.length !== 1 ||
                  parent.arguments[0] !== node
                )
                  bypasses.push(file)
              }
              ts.forEachChild(node, visit)
            }
            visit(source)
          }
        }
      }
    }
    walk(root)
    expect(bypasses).toEqual([])
  })
  it('every existing app invocation refuses plugin senders before reaching its handler', async () => {
    const f = await host(),
      backend = { handle: vi.fn(), removeHandler: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
      appHandler = vi.fn(() => 'private app data')
    guardedAppIpc(backend).handle('app:fictional', appHandler)
    const call = backend.handle.mock.calls[0]![1]
    expect(() => call({ sender: f.contents })).toThrow('Plugin unavailable.')
    await f.view.close()
    expect(() => call({ sender: f.contents })).toThrow()
    expect(appHandler).not.toHaveBeenCalled()
    for (const file of [
      'index.ts',
      'provider-snapshots.ts',
      'updates-in-the-app.ts',
      'workspaces-in-the-app.ts',
    ])
      expect(readFileSync(resolve(__dirname, '../src/main', file), 'utf8')).toContain(
        "import { ipcMain } from './app-ipc'",
      )
  })
})
