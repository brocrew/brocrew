import type { AddressInfo } from 'node:net'
import { execFile } from 'node:child_process'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { CallReceipts } from '../../shared/call-receipts.js'
import { createAuthMiddleware } from '../../shared/http-auth.js'
import { createLogger, type Logger } from '../../shared/logger.js'
import { startMcpHttp } from '../../shared/mcp-http.js'
import releaseMetadata from '../manifest-template.json' with { type: 'json' }
import oauthClient from '../oauth-client.json' with { type: 'json' }
import { createAccountStore } from './accounts.js'
import { registerAdminRoutes } from './adminRoutes.js'
import type { GoogleConfig } from './config.js'
import { Google, GOOGLE, type Endpoints } from './google.js'
import { createSignIn } from './signIn.js'
import { createToolServer } from './toolServer.js'
import { createGoogleTools } from './tools.js'

export const VERSION = releaseMetadata.version
const HOST = '127.0.0.1'

export interface AppDeps {
  /** Tests stand in for Google, the browser and the clock; the real plugin passes none of these. */
  fetch?: typeof fetch
  endpoints?: Endpoints
  client?: { id: string; secret: string }
  openBrowser?: (url: string) => Promise<void>
  signInTimeoutMs?: number
  now?: () => number
  logger?: Logger
}
export interface RunningGoogle {
  httpServer: { address(): AddressInfo | string | null }
  close(): Promise<void>
}

function openInBrowser(url: string): Promise<void> {
  const windows = process.platform === 'win32'
  return new Promise((resolve, reject) =>
    execFile(
      windows ? 'rundll32' : 'open',
      windows ? ['url.dll,FileProtocolHandler', url] : [url],
      (error) => (error ? reject(error) : resolve()),
    ),
  )
}

export async function startGoogle(
  config: GoogleConfig,
  deps: AppDeps = {},
): Promise<RunningGoogle> {
  const logger = deps.logger ?? createLogger('google')
  const client = deps.client ?? { id: oauthClient.clientId, secret: oauthClient.clientSecret }
  const endpoints = deps.endpoints ?? GOOGLE
  const accounts = createAccountStore(config.home)
  const google = new Google(accounts, {
    fetch: deps.fetch ?? fetch,
    endpoints,
    client,
    now: deps.now ?? Date.now,
  })
  const signIn = createSignIn({
    google,
    accounts,
    logger,
    openBrowser: deps.openBrowser ?? openInBrowser,
    timeoutMs: deps.signInTimeoutMs,
  })
  const tools = createGoogleTools({ config, google, endpoints })
  const receipts = new CallReceipts()
  const app = createMcpExpressApp({ host: HOST, allowedHosts: ['localhost', HOST, '[::1]'] })
  app.use(createAuthMiddleware(config.token, config.adminToken, logger))
  const server = await startMcpHttp({
    app,
    port: config.port,
    host: HOST,
    createTransport: (settings) => new StreamableHTTPServerTransport(settings),
    connect: (transport) => createToolServer('google', VERSION, tools, receipts).connect(transport),
    isInitializeRequest,
    setupRoutes: () =>
      registerAdminRoutes(app, {
        accounts,
        google,
        signIn,
        logger,
        version: VERSION,
        configured: client.id !== '',
      }),
  })
  logger.info('listening', { host: HOST, port: (server.httpServer.address() as AddressInfo).port })
  return {
    httpServer: server.httpServer,
    close: async () => {
      await signIn.close()
      await server.close()
    },
  }
}
