import type { AddressInfo } from 'node:net'
import { startHttpMcpServer } from './shared/httpMcpServer.js'
import type { RunningHttpMcpServer } from './shared/httpMcpServer.js'
import { createToolServer } from './shared/toolServer.js'
import type { Bridge } from './bridge.js'
import type { WhatsAppConfig } from './config.js'
import { createAuthMiddleware } from './http/auth.js'
import { registerAdminRoutes } from './http/adminRoutes.js'
import { createLogger } from './logger.js'
import type { Logger } from './logger.js'
import { createSendPolicy } from './policy.js'
import { createSettingsStore } from './settings.js'
import type { SettingsStore } from './settings.js'
import { createWhatsAppTools } from './tools/index.js'
import { CallReceipts } from '../../shared/call-receipts.js'
import releaseMetadata from '../manifest-template.json' with { type: 'json' }
export const VERSION = releaseMetadata.version
export interface AppDeps {
  bridge: Bridge
  settings?: SettingsStore
  logger?: Logger
  now?: () => number
}
export interface RunningWhatsApp {
  httpServer: RunningHttpMcpServer['httpServer']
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
    policy: createSendPolicy(deps.now),
  })
  const receipts = new CallReceipts()
  const server = await startHttpMcpServer({
    port: config.port,
    middleware: [createAuthMiddleware(config.token, config.adminToken, logger)],
    createServer: () => createToolServer({ name: 'whatsapp', version: VERSION, tools, receipts }),
    setupRoutes: (app) =>
      registerAdminRoutes(app, { bridge: deps.bridge, settings, logger, version: VERSION }),
  })
  logger.info('listening', {
    host: '127.0.0.1',
    port: (server.httpServer.address() as AddressInfo).port,
  })
  return { httpServer: server.httpServer, settings, close: () => server.close() }
}
