import { watchGroupMessages } from './subscriptions.js'
import type { conversationMessages } from '../../shared/conversation-messages.js'
import type { AddressInfo } from 'node:net'
import type { Server as HttpServer } from 'node:http'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { startMcpHttp } from '../../shared/mcp-http.js'
import { createToolServer } from './shared/toolServer.js'
import type { Bridge } from './bridge.js'
import type { WhatsAppConfig } from './config.js'
import { createAuthMiddleware } from './http/auth.js'
import { registerAdminRoutes } from './http/adminRoutes.js'
import { createLogger } from './logger.js'
import type { Logger } from './logger.js'
import { createSettingsStore } from './settings.js'
import type { SettingsStore } from './settings.js'
import { createWhatsAppTools } from './tools/index.js'
import { CallReceipts } from '../../shared/call-receipts.js'
import releaseMetadata from '../manifest-template.json' with { type: 'json' }
export const VERSION = releaseMetadata.version
export interface AppDeps {
  bridge: Bridge
  messages?: ReturnType<typeof conversationMessages>
  settings?: SettingsStore
  logger?: Logger
}
export interface RunningWhatsApp {
  httpServer: HttpServer
  settings: SettingsStore
  close(): Promise<void>
}
export async function startWhatsApp(
  config: WhatsAppConfig,
  deps: AppDeps,
): Promise<RunningWhatsApp> {
  const logger = deps.logger ?? createLogger('whatsapp')
  const settings = deps.settings ?? createSettingsStore(config.home)
  const tools = createWhatsAppTools({
    config,
    bridge: deps.bridge,
    settings,
  })
  const receipts = new CallReceipts()
  const server = await startMcpHttp({
    createApp: (hosts) =>
      createMcpExpressApp(hosts).use(createAuthMiddleware(config.token, config.adminToken, logger)),
    port: config.port,
    createTransport: (settings) => new StreamableHTTPServerTransport(settings),
    connect: (transport) =>
      createToolServer({ name: 'whatsapp', version: VERSION, tools, receipts }).connect(transport),
    isInitializeRequest,
    setupRoutes: (app) =>
      registerAdminRoutes(app, { bridge: deps.bridge, settings, logger, version: VERSION }),
  })
  const subscriptions = watchGroupMessages({
    home: config.home,
    bridge: deps.bridge,
    settings,
    logger,
    messages: deps.messages,
  })
  logger.info('listening', {
    host: '127.0.0.1',
    port: (server.httpServer.address() as AddressInfo).port,
  })
  return {
    httpServer: server.httpServer,
    settings,
    async close() {
      await subscriptions.close()
      await server.close()
    },
  }
}
