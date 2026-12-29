import { realpathSync } from 'node:fs'
import type { Server } from 'node:http'
import { fileURLToPath } from 'node:url'
import { announceListening } from './announce-listening.js'

/** Runs a plugin's server when `entry` is the file that was started, until it is told to end. */
export function runPlugin(
  name: string,
  entry: string,
  start: () => Promise<{ httpServer: Server; close: () => Promise<void> }>,
) {
  async function serve() {
    const plugin = await start()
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
  if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(entry))
    serve().catch(() => {
      process.stderr.write(`${name}: could not start the plugin\n`)
      process.exitCode = 1
    })
}
