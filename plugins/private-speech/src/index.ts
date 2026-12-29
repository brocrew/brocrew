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
  const beside = path.dirname(here)
  const plugin = await startPrivateSpeech(loadConfig(process.env), {
    program: path.join(
      beside,
      'bin',
      process.platform === 'win32' ? 'speech-engine.exe' : 'speech-engine',
    ),
    sha256: BROCREW_ENGINE_SHA256,
    voices: path.join(beside, 'voices'),
    rules: path.join(beside, 'text_processing_rs_bg.wasm'),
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
