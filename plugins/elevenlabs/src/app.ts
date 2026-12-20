import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { CallReceipts } from '../../shared/call-receipts.js'
import { createAuthMiddleware } from '../../shared/http-auth.js'
import { createLogger } from '../../shared/logger.js'
import { startMcpHttp } from '../../shared/mcp-http.js'
import manifest from '../manifest-template.json' with { type: 'json' }
import { registerAdminRoutes } from './adminRoutes.js'
import type { loadConfig } from './config.js'
import { elevenLabs } from './elevenlabs.js'
import { playQueue } from './playQueue.js'
import { systemPlayer } from './player.js'
import { speechService } from './speech.js'
import { voiceStore } from './state.js'
import { createToolServer } from './toolServer.js'

const host = '127.0.0.1'

export async function startElevenLabs(
  { home, port, token, adminToken }: ReturnType<typeof loadConfig>,
  {
    baseUrl,
    player = systemPlayer(),
    logger = createLogger('elevenlabs'),
  }: {
    baseUrl?: string
    player?: ReturnType<typeof systemPlayer>
    logger?: ReturnType<typeof createLogger>
  } = {},
) {
  const store = voiceStore(home)
  const playback = playQueue(home, player, logger)
  const speech = speechService(store, elevenLabs(baseUrl), playback, player)
  const app = createMcpExpressApp({ host, allowedHosts: [host, 'localhost', '[::1]'] })
  // Match the supervisor packet limit so Settings can forward full templates and preview text.
  app.use(createAuthMiddleware(token, adminToken, logger, 16 * 1024))
  registerAdminRoutes(app, store, speech, logger, manifest.version)
  const receipts = new CallReceipts()
  const http = await startMcpHttp({
    app,
    host,
    port,
    isInitializeRequest,
    createTransport: (options) => new StreamableHTTPServerTransport(options),
    connect(transport) {
      return createToolServer(manifest.version, speech, store, receipts).connect(transport)
    },
  })
  return {
    httpServer: http.httpServer,
    close: async () => {
      await Promise.all([playback.close(), http.close()])
    },
  }
}
