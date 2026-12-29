import fs from 'node:fs'
import path from 'node:path'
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
import { agentVoices } from '../../shared/speaking/agent-voices.js'
import { playQueue } from '../../shared/speaking/play-queue.js'
import { systemPlayer } from '../../shared/speaking/player.js'
import { speechService } from '../../shared/speaking/speech.js'
import { speakingTools } from '../../shared/speaking/tools.js'
import manifest from '../manifest-template.json' with { type: 'json' }
import { registerAdminRoutes } from './adminRoutes.js'
import type { loadConfig } from './config.js'
import { engineStore } from './download.js'
import { FIHRIA, VOXCPM2, type Engine } from './engine.js'
import { engineProgram } from './program.js'
import { transcriber } from './transcriber.js'
import { voiceMaker } from './voice-maker.js'
import { writingOut } from './written-out.js'

const TOOL_WORDS = {
  voice: 'a Private Speech voice',
  chosen: 'your chosen Private Speech voice',
  listing: 'List the made-up voices of Private Speech, how each sounds',
  unavailable: 'Private Speech is unavailable. Try again.',
  wantsTo: {
    list_voices: 'see the Private Speech voices',
    choose_voice: 'choose its Private Speech voice',
    speak: 'speak aloud with Private Speech',
  },
}

export async function startPrivateSpeech(
  { home, bin, scratch, port, token, adminToken }: ReturnType<typeof loadConfig>,
  /** `voices` holds their clips, `rules` is the file that writes numbers out in words. */
  parts: { program: string; sha256: string; voices: string; rules: string },
  {
    engine = FIHRIA,
    voiceEngine = VOXCPM2,
    player = systemPlayer(),
    speaks = process.platform === 'darwin',
    logger = createLogger('private-speech'),
    freeBytes,
    silenceMs,
    idleMs,
    spareMs,
    progressMs,
  }: {
    engine?: Engine
    voiceEngine?: Engine
    player?: ReturnType<typeof systemPlayer>
    /** Whether it has voices; build.mjs leaves their files out where it doesn't. */
    speaks?: boolean
    logger?: ReturnType<typeof createLogger>
    /** Set by tests only. */
    freeBytes?: (folder: string) => number
    silenceMs?: number
    idleMs?: number
    spareMs?: number
    progressMs?: number
  } = {},
) {
  // A crash can leave a converted recording behind.
  for (const left of fs.readdirSync(scratch))
    fs.rmSync(path.join(scratch, left), { recursive: true, force: true })
  /** One downloaded engine with the program that runs it. */
  function part(which: Engine) {
    const store = engineStore(home, which, logger, {
      freeBytes,
      silenceMs,
      onWhole: () => running.prepare(),
    })
    const running: ReturnType<typeof engineProgram> = engineProgram(
      { program: parts.program, sha256: parts.sha256, home, bin, scratch },
      store.files,
      logger,
      { idleMs },
    )
    return { store, running }
  }
  const hearing = part(engine)
  const speaking = part(voiceEngine)
  const chosen = agentVoices(home)
  const maker = voiceMaker(
    speaking.store,
    speaking.running,
    parts.voices,
    writingOut(parts.rules, logger),
  )
  const playback = playQueue(scratch, player, logger, maker, spareMs)
  const speech = speechService(chosen, maker, playback, player)
  const receipts = new CallReceipts()
  const http = await startMcpHttp({
    createApp: (hosts) =>
      createMcpExpressApp(hosts).use(createAuthMiddleware(token, adminToken, logger, 16 * 1024)),
    setupRoutes: (app) =>
      registerAdminRoutes(app, {
        parts: { speech: hearing, voices: speaking },
        transcribe: transcriber(hearing.running, scratch),
        speech,
        chosen,
        speaks,
        version: manifest.version,
      }),
    port,
    isInitializeRequest,
    createTransport: (options) => new StreamableHTTPServerTransport(options),
    // Agents have recordings transcribed with the app's own tool, so these are for speaking only.
    connect(transport) {
      const tools = speakingTools(TOOL_WORDS, speech, chosen, receipts, progressMs)
      const server = new Server(
        { name: manifest.id, version: manifest.version },
        { capabilities: tools.capabilities },
      )
      server.setRequestHandler(
        ListToolsRequestSchema,
        speaks ? tools.listTools : () => ({ tools: [] }),
      )
      server.setRequestHandler(CallToolRequestSchema, tools.callTool)
      return server.connect(transport)
    },
  })
  return {
    httpServer: http.httpServer,
    close: async () => {
      // Playback first: a call still waiting for its message is told that it was not played.
      await playback.close()
      await Promise.all(
        [hearing, speaking].flatMap(({ store, running }) => [store.stop(), running.stop()]),
      )
      await http.close()
    },
  }
}
