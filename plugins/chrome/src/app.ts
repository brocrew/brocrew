import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import type { Server as HttpServer } from 'node:http'
import { startMcpHttp } from '../../shared/mcp-http.js'
import { createToolServer } from './shared/toolServer.js'
import { ConfigError } from './config.js'
import type { AgentChromeConfig } from './config.js'
import { createAuthMiddleware } from './http/auth.js'
import { registerAdminRoutes } from './http/adminRoutes.js'
import type { LocalFileGuardConfig } from './localFileGuard.js'
import { createLogger } from './logger.js'
import type { Logger } from './logger.js'
import { createProfileStore } from './profiles/store.js'
import { createSharedProfileStore } from './profiles/sharedStore.js'
import type { ProfileStore } from './profiles/store.js'
import type { ProfileBrowser } from './browser/profileBrowser.js'
import { createKeyedSerializer } from './shared/browser/browser-lease.js'
import type { KeyedSerializer } from './shared/browser/browser-lease.js'
import { createWindowTasks } from './windows.js'
import type { WindowTasks } from './windows.js'
import { TabRegistry } from './tabs.js'
import { createProfileOpener } from './openWindow.js'
import { createAgentChromeTools } from './tools/index.js'
import { createCallJournal } from './callJournal.js'
import type { CallJournal } from './callJournal.js'
import { privateFolder } from './privatePaths.js'
import { CallReceipts } from '../../shared/call-receipts.js'
import { retryAsync } from '../../shared/atomic-file.js'
import releaseMetadata from '../manifest-template.json' with { type: 'json' }
export const VERSION = releaseMetadata.version
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])
export interface AppDeps {
  browser: ProfileBrowser
  store?: ProfileStore
  serializer?: KeyedSerializer
  logger?: Logger
  guard?: () => LocalFileGuardConfig
  tabs?: TabRegistry
  windows?: WindowTasks
}
export interface RunningAgentChrome {
  httpServer: HttpServer
  store: ProfileStore
  tabs: TabRegistry
  windows: WindowTasks
  close(): Promise<void>
}
export async function startAgentChrome(
  config: AgentChromeConfig,
  deps: AppDeps,
): Promise<RunningAgentChrome> {
  const logger = deps.logger ?? createLogger('agent-chrome')
  const host = process.env.MCP_BIND_HOST?.trim() || '127.0.0.1'
  if (!LOOPBACK.has(host))
    throw new ConfigError('agent-chrome listens on loopback only; unset MCP_BIND_HOST')
  const store =
    deps.store ??
    (config.shared
      ? createSharedProfileStore({
          home: config.home,
          shared: config.shared.root,
          workspaceId: config.shared.workspaceId,
          workspaceLabel: config.shared.workspaceLabel,
          migrationApproved: config.shared.migrationApproved,
        })
      : createProfileStore({ home: config.home }))
  for (const p of store.list().filter((r) => r.temporary)) {
    await deps.browser
      .exclusive(p.name, async () => {
        await deps.browser.close(p.name).catch(() => undefined)
        await retryAsync(() => store.remove(p.name))
      })
      .catch(() => logger.warn('temporary profile could not be removed at start'))
    logger.info('admin action', {
      action: 'delete',
      profile: p.name,
      actor: 'server-start-sweep',
      temporary: true,
    })
  }
  const tabs = deps.tabs ?? new TabRegistry()
  const windows: WindowTasks = deps.windows ?? createWindowTasks({ browser: deps.browser })
  const tools = createAgentChromeTools({
    store,
    browser: deps.browser,
    windows,
    tabs,
    serializer: deps.serializer ?? createKeyedSerializer(),
    guard:
      deps.guard ??
      (() => ({ roots: [config.workspace], hostHome: '', mount: '', maxBytes: 50 * 1024 * 1024 })),
    downloadsRoot: config.downloadsRoot,
    logger,
  })
  let journal: CallJournal | undefined
  try {
    const dir = privateFolder(config.home, path.join(config.home, 'diagnostics'), true)
    journal = createCallJournal({ dir, version: VERSION, warn: (m) => logger.warn(m) })
  } catch {
    logger.warn('call journal unavailable')
  }
  const receipts = new CallReceipts()
  const server = await startMcpHttp({
    createApp: (hosts) =>
      createMcpExpressApp(hosts).use(createAuthMiddleware(config.token, config.adminToken, logger)),
    port: config.port,
    host,
    createTransport: (settings) => new StreamableHTTPServerTransport(settings),
    connect: (transport) =>
      createToolServer({
        name: 'agent-chrome',
        version: VERSION,
        tools,
        receipts,
        observe: journal?.begin,
      }).connect(transport),
    isInitializeRequest,
    onRequestError: (error) => console.error('Error handling MCP request:', error),
    setupRoutes: (app) =>
      registerAdminRoutes(app, {
        store,
        browser: deps.browser,
        windows,
        tabs,
        opener: createProfileOpener({
          browser: deps.browser,
          logger,
          profileExists: (name) => store.get(name) !== undefined,
        }),
        logger,
        version: VERSION,
      }),
  })
  logger.info('listening', {
    host: '127.0.0.1',
    port: (server.httpServer.address() as AddressInfo).port,
  })
  return {
    httpServer: server.httpServer,
    store,
    tabs,
    windows,
    close: async () => {
      for (const p of store.list()) await deps.browser.close(p.name).catch(() => undefined)
      await server.close()
      journal?.close()
    },
  }
}
