import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLogger } from '../../shared/logger.js'
import { startGoogle } from './app.js'
import { ConfigError, loadConfig } from './config.js'
import { announceListening } from '../../shared/announce-listening.js'

async function main(): Promise<void> {
  const logger = createLogger('google')
  const running = await startGoogle(loadConfig(process.env), { logger }).catch((e: unknown) => {
    const why = e instanceof ConfigError ? e.message : e instanceof Error ? e.name : 'unknown error'
    process.stderr.write(`google: cannot start: ${why}\n`)
    return process.exit(1)
  })
  announceListening(running.httpServer)
  const stop = () => void running.close().finally(() => process.exit(0))
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  process.on('unhandledRejection', (e) =>
    logger.error('unhandled rejection', { errorName: e instanceof Error ? e.name : typeof e }),
  )
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main()
