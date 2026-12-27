import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { CallReceipts } from '../../shared/call-receipts.js'
import { createAuthMiddleware } from '../../shared/http-auth.js'
import { createLogger } from '../../shared/logger.js'
import { startMcpHttp } from '../../shared/mcp-http.js'
import { openInBrowser } from '../../shared/open-in-browser.js'
import manifest from '../manifest-template.json' with { type: 'json' }
import { registerAdminRoutes } from './adminRoutes.js'
import type { loadConfig } from './config.js'
import { elevenLabs } from './elevenlabs.js'
import { playQueue } from './playQueue.js'
import { systemPlayer } from './player.js'
import { speechService } from './speech.js'
import { voiceStore } from './state.js'
import { createToolServer } from './toolServer.js'

export async function startElevenLabs(
  { home, port, token, adminToken }: ReturnType<typeof loadConfig>,
  {
    baseUrl,
    player = systemPlayer(),
    logger = createLogger('elevenlabs'),
    openBrowser = openInBrowser,
    spareMs,
    progressMs,
    transcribeMs,
  }: {
    baseUrl?: string
    player?: ReturnType<typeof systemPlayer>
    logger?: ReturnType<typeof createLogger>
    openBrowser?: (url: string) => Promise<void>
    /** Shortened by tests only. */
    spareMs?: number
    progressMs?: number
    transcribeMs?: number
  } = {},
) {
  const store = voiceStore(home)
  const playback = playQueue(home, player, logger, spareMs)
  const speech = speechService(store, elevenLabs(baseUrl, fetch, transcribeMs), playback, player)
  const receipts = new CallReceipts()
  const http = await startMcpHttp({
    // Match the supervisor packet limit so Settings can forward full templates and preview text.
    createApp: (hosts) =>
      createMcpExpressApp(hosts).use(createAuthMiddleware(token, adminToken, logger, 16 * 1024)),
    setupRoutes: (app) =>
      registerAdminRoutes(app, store, speech, logger, manifest.version, openBrowser),
    port,
    isInitializeRequest,
    createTransport: (options) => new StreamableHTTPServerTransport(options),
    connect(transport) {
      return createToolServer(manifest.version, speech, store, receipts, progressMs).connect(
        transport,
      )
    },
  })
  return {
    httpServer: http.httpServer,
    close: async () => {
      // Playback first: a call still waiting for its message is told that it was not played.
      await playback.close()
      await new Promise((resolve) => setImmediate(resolve))
      await http.close()
    },
  }
}
