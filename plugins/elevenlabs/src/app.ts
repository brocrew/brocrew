import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  CallToolRequestSchema,
  isInitializeRequest,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { CallReceipts } from '../../shared/call-receipts.js'
import { createAuthMiddleware } from '../../shared/http-auth.js'
import { createLogger } from '../../shared/logger.js'
import { startMcpHttp } from '../../shared/mcp-http.js'
import { openInBrowser } from '../../shared/open-in-browser.js'
import { playQueue } from '../../shared/speaking/play-queue.js'
import { systemPlayer } from '../../shared/speaking/player.js'
import { speechService } from '../../shared/speaking/speech.js'
import { speakingTools } from '../../shared/speaking/tools.js'
import manifest from '../manifest-template.json' with { type: 'json' }
import { registerAdminRoutes } from './adminRoutes.js'
import type { loadConfig } from './config.js'
import { elevenLabs } from './elevenlabs.js'
import { voiceStore } from './state.js'
import { elevenLabsAccount, elevenLabsVoices, SPEED } from './voices.js'
import { WANTS_TO } from './wants-to.js'

const TOOL_WORDS = {
  voice: 'an ElevenLabs voice',
  chosen: 'your chosen ElevenLabs voice',
  listing:
    'List ElevenLabs voices with their labels (for example gender, accent, age), description',
  search: 'A word to search for.',
  speed: SPEED,
  unavailable: 'ElevenLabs speech is unavailable. Try again.',
  wantsTo: WANTS_TO,
}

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
  const api = elevenLabs(baseUrl, fetch, transcribeMs)
  const voices = elevenLabsVoices(store, api)
  const playback = playQueue(home, player, logger, voices, spareMs)
  const speech = speechService(store, voices, playback, player)
  const account = elevenLabsAccount(store, api, playback.signal)
  const receipts = new CallReceipts()
  const http = await startMcpHttp({
    // Match the supervisor packet limit so Settings can forward full templates and preview text.
    createApp: (hosts) =>
      createMcpExpressApp(hosts).use(createAuthMiddleware(token, adminToken, logger, 16 * 1024)),
    setupRoutes: (app) =>
      registerAdminRoutes(app, store, account, speech, logger, manifest.version, openBrowser),
    port,
    isInitializeRequest,
    createTransport: (options) => new StreamableHTTPServerTransport(options),
    connect(transport) {
      const tools = speakingTools(TOOL_WORDS, speech, store, receipts, progressMs)
      const server = new Server(
        { name: manifest.id, version: manifest.version },
        { capabilities: tools.capabilities },
      )
      server.setRequestHandler(ListToolsRequestSchema, tools.listTools)
      server.setRequestHandler(CallToolRequestSchema, tools.callTool)
      return server.connect(transport)
    },
  })
  return {
    httpServer: http.httpServer,
    close: async () => {
      // Playback first: a call still waiting for its message is told that it was not played.
      await playback.close()
      await http.close()
    },
  }
}
