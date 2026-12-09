import { dirname } from 'node:path'
// The wire initialises Zod before the provider's MCP schemas use its constructors.
import { runServer, serverRoot, systemDeps } from './command'
import { codexServer } from '@brobot2/runtime/codex'
import { serverAgentFolders } from './agent-folders'

// The server program: its providers are named here and nowhere else in it.
const deps = systemDeps(
  { codex: codexServer(serverRoot(), dirname(process.execPath)) },
  serverAgentFolders(dirname(process.argv[1]!)),
)

runServer(process.argv.slice(2), deps).catch((error: Error) => {
  process.stderr.write(`${error.message}\n`)
  process.exit(1)
})
