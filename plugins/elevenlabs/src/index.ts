import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { announceListening } from '../../shared/announce-listening.js'
import { startElevenLabs } from './app.js'
import { loadConfig } from './config.js'

async function serve() {
  const plugin = await startElevenLabs(loadConfig(process.env))
  const shutdown = () => {
    plugin.close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
  announceListening(plugin.httpServer)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  serve().catch(() => {
    process.stderr.write('elevenlabs: could not start the plugin\n')
    process.exitCode = 1
  })
}
