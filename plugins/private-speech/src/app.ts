import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { createAuthMiddleware } from '../../shared/http-auth.js'
import { createLogger } from '../../shared/logger.js'
import { startMcpHttp } from '../../shared/mcp-http.js'
import manifest from '../manifest-template.json' with { type: 'json' }
import { registerAdminRoutes } from './adminRoutes.js'
import type { loadConfig } from './config.js'
import { engineStore } from './download.js'
import { FIHRIA, type Engine } from './engine.js'
import { engineProgram } from './program.js'
import { transcriber } from './transcriber.js'

export async function startPrivateSpeech(
  { home, bin, scratch, port, token, adminToken }: ReturnType<typeof loadConfig>,
  program: { path: string; sha256: string },
  {
    engine = FIHRIA,
    logger = createLogger('private-speech'),
    memory = os.totalmem(),
    freeBytes,
    silenceMs,
    idleMs,
  }: {
    engine?: Engine
    logger?: ReturnType<typeof createLogger>
    memory?: number
    /** Set by tests only. */
    freeBytes?: (folder: string) => number
    silenceMs?: number
    idleMs?: number
  } = {},
) {
  // A crash can leave a converted recording behind.
  for (const left of fs.readdirSync(scratch))
    fs.rmSync(path.join(scratch, left), { recursive: true, force: true })
  const store = engineStore(home, engine, logger, {
    freeBytes,
    silenceMs,
    onWhole: () => running.prepare(),
  })
  const running: ReturnType<typeof engineProgram> = engineProgram(
    { program: program.path, sha256: program.sha256, home, bin, scratch },
    store.files,
    logger,
    { idleMs },
  )
  const http = await startMcpHttp({
    createApp: (hosts) =>
      createMcpExpressApp(hosts).use(createAuthMiddleware(token, adminToken, logger, 16 * 1024)),
    setupRoutes: (app) =>
      registerAdminRoutes(app, {
        store,
        memory,
        needs: engine.memory,
        letGo: running.stop,
        transcribe: transcriber(running, scratch),
        version: manifest.version,
      }),
    port,
    isInitializeRequest,
    createTransport: (options) => new StreamableHTTPServerTransport(options),
    // Agents have recordings transcribed with the app's own tool, so this plugin brings none.
    connect(transport) {
      const server = new Server(
        { name: manifest.id, version: manifest.version },
        { capabilities: { tools: {} } },
      )
      server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }))
      return server.connect(transport)
    },
  })
  return {
    httpServer: http.httpServer,
    close: async () => {
      await Promise.all([store.stop(), running.stop()])
      await http.close()
    },
  }
}
