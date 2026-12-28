import path from 'node:path'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { announceListening } from '../../shared/announce-listening.js'
import { startPrivateSpeech } from './app.js'
import { loadConfig } from './config.js'

/** The engine program's SHA-256, written in when the package is built. */
declare const BROCREW_ENGINE_SHA256: string

const here = fileURLToPath(import.meta.url)

async function serve() {
  const plugin = await startPrivateSpeech(loadConfig(process.env), {
    path: path.join(
      path.dirname(here),
      'bin',
      process.platform === 'win32' ? 'speech-engine.exe' : 'speech-engine',
    ),
    sha256: BROCREW_ENGINE_SHA256,
  })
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

if (process.argv[1] && realpathSync(process.argv[1]) === here) {
  serve().catch(() => {
    process.stderr.write('private-speech: could not start the plugin\n')
    process.exitCode = 1
  })
}
