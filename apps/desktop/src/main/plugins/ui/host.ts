import { session, WebContentsView } from 'electron'
import type { IpcMain, IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { VerifiedPluginPackage } from '../package-verifier'
import {
  exact,
  plain,
  PLUGIN_UI_LIMITS,
  PLUGIN_UI_RPC,
  PLUGIN_UI_UNAVAILABLE,
} from '../../../shared/plugin-ui'
import { PluginUiAssets } from './assets'
import type { PluginUiBinding } from './binding'
import { markPluginSender, markPluginSession } from './senders'
import { PluginPageTools } from './tool-rpc'
import type { PluginSettingsDefinition } from '../../../shared/plugin-contract'

interface Registered {
  generation: string
  accepts(frame: WebFrameMain | null): boolean
  rpc: Pick<PluginPageTools, 'invoke' | 'close'>
}
const registered = new Map<WebContents, Registered>()
export function installPluginUiRpc(ipc: Pick<IpcMain, 'handle'>): void {
  ipc.handle(
    PLUGIN_UI_RPC,
    async (event: IpcMainInvokeEvent, input: unknown, ...extra: unknown[]) => {
      const view = registered.get(event.sender)
      if (
        !view ||
        !plain(input) ||
        !exact(input, ['generation', 'packet']) ||
        extra.length ||
        input.generation !== view.generation ||
        !view.accepts(event.senderFrame)
      )
        return { ok: false, error: PLUGIN_UI_UNAVAILABLE }
      try {
        return { ok: true, data: await view.rpc.invoke(input.packet) }
      } catch {
        return { ok: false, error: PLUGIN_UI_UNAVAILABLE }
      }
    },
  )
}
interface PluginUiHostLifetime {
  verified: VerifiedPluginPackage
  binding: Readonly<PluginUiBinding>
  current(binding: Readonly<PluginUiBinding>): boolean
  /** Controller wires lease loss, uninstall, upgrade and restore to this revoker. */
  onInvalidate(revoke: () => void | Promise<void>): () => void
  detached?(): void
  hostViewId?: string
  page?: PluginSettingsDefinition
}
export type PluginUiHostOptions = PluginUiHostLifetime & {
  tools: ConstructorParameters<typeof PluginPageTools>[0]
}
export interface PluginConfigurationView {
  readonly view: WebContentsView
  readonly origin: string
  readonly hostViewId?: string
  close(): Promise<void>
}
/** A failed open's refusal, with the closed step that refused it and the cause's code. */
const refusal = (step: string, cause?: unknown) =>
  Object.assign(new Error(PLUGIN_UI_UNAVAILABLE), {
    step,
    code: (cause as { code?: unknown } | undefined)?.code,
  })
export async function openPluginConfigurationView(
  options: PluginUiHostOptions,
): Promise<PluginConfigurationView> {
  const id = randomUUID(),
    generation = randomUUID(),
    assets = (() => {
      try {
        return new PluginUiAssets(options.verified, id, options.page)
      } catch (error) {
        throw refusal('assets', error)
      }
    })()
  const binding = Object.freeze({ ...options.binding })
  const authorized = () => {
    try {
      return options.current(binding)
    } catch {
      return false
    }
  }
  if (
    binding.pluginId !== options.verified.manifest.id ||
    !/^[a-f0-9]{64}$/.test(binding.releaseDigest) ||
    !authorized()
  )
    throw refusal('binding')
  const isolated = session.fromPartition(`plugin-ui:${id}`, { cache: false })
  markPluginSession(isolated)
  const view = new WebContentsView({
    webPreferences: {
      session: isolated,
      preload: join(__dirname, '../preload/plugin-ui.js'),
      additionalArguments: [`--brocrew-plugin-generation=${generation}`],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })
  const contents = view.webContents
  markPluginSender(contents)
  let closed = false,
    frame: WebFrameMain | null = null,
    loaded = false,
    cleanup: Promise<void> | undefined,
    /** What closed the view while it was loading, for the refusal. */
    closedBy: string | undefined
  const closeFor = (why: string) => {
    closedBy ??= why
    void close()
  }
  const lifecycle: { stop?: () => void } = {}
  const loadAbort = new AbortController()
  const current = () => {
    const live = !closed && !contents.isDestroyed() && authorized()
    if (!live && !closed) closeFor(contents.isDestroyed() ? 'destroyed' : 'unauthorized')
    return live
  }
  const accepts = (sender: WebFrameMain | null): boolean => {
    try {
      return (
        current() &&
        sender !== null &&
        sender === frame &&
        sender === contents.mainFrame &&
        sender.url === assets.entry &&
        contents.getURL() === assets.entry
      )
    } catch {
      return false
    }
  }
  const rpc = new PluginPageTools({
    ...options.tools,
    current: () => accepts(frame) && options.tools.current(),
  })
  const close = (): Promise<void> => {
    if (cleanup) return cleanup
    closed = true
    frame = null
    registered.delete(contents)
    loadAbort.abort()
    rpc.close()
    try {
      lifecycle.stop?.()
    } catch {
      /* teardown must continue */
    }
    cleanup = Promise.resolve().then(async () => {
      try {
        options.detached?.()
      } catch {
        /* A closing observer cannot prevent teardown. */
      }
      try {
        if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
      } finally {
        const results = await Promise.allSettled([
          Promise.resolve().then(() => isolated.protocol.unhandle('brocrew-plugin')),
          Promise.resolve().then(() => isolated.clearStorageData()),
          Promise.resolve().then(() => isolated.clearCache()),
          Promise.resolve().then(() => isolated.closeAllConnections()),
        ])
        for (const result of results)
          if (result.status === 'rejected')
            console.error('Plugin Configure cleanup failed:', result.reason)
      }
    })
    void cleanup.catch((error: unknown) => console.error('Plugin Configure close failed:', error))
    return cleanup
  }
  try {
    registered.set(contents, { generation, accepts, rpc })
    isolated.protocol.handle('brocrew-plugin', (request) => assets.response(request))
    contents.on('did-navigate', () => {
      loaded = true
      frame = contents.mainFrame
    })
    contents.on('render-process-gone', () => {
      closeFor('renderer-gone')
    })
    contents.on('destroyed', () => {
      void close()
    })
    lifecycle.stop = options.onInvalidate(() => {
      closedBy ??= 'invalidated'
      return close()
    })
    if (closed) lifecycle.stop()
    if (closed) throw refusal('revoked')
    let timer: ReturnType<typeof setTimeout> | undefined
    let canceled: (() => void) | undefined
    const revoked = new Promise<never>((_resolve, reject) => {
      canceled = () => reject(refusal(closedBy ?? 'revoked'))
      loadAbort.signal.addEventListener('abort', canceled, { once: true })
    })
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(refusal('load-timeout')), PLUGIN_UI_LIMITS.timeout)
    })
    await Promise.race([
      Promise.resolve()
        .then(() => contents.loadURL(assets.entry))
        .catch((error: unknown) => {
          throw refusal(closedBy ?? 'load', error)
        }),
      revoked,
      deadline,
    ]).finally(() => {
      clearTimeout(timer)
      if (canceled) loadAbort.signal.removeEventListener('abort', canceled)
    })
    if (!current()) throw refusal(closedBy ?? 'revoked')
    if (!loaded) throw refusal('not-navigated')
  } catch (error) {
    await close()
    throw (error as { step?: unknown } | null)?.step ? error : refusal('open', error)
  }
  return {
    view,
    origin: assets.origin,
    close,
    ...(options.hostViewId ? { hostViewId: options.hostViewId } : {}),
  }
}
