import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
// The wire initialises Zod before the provider's MCP schemas use its constructors.
import { runServer, serverRoot, systemDeps } from './command'
import { codexServer } from '@brobot2/runtime/codex'
import { claudeServer } from '@brobot2/runtime/claude'
import { agentHost } from '@brobot2/runtime/host'
import { serverAgentFolders } from './agent-folders'

// A user service's PATH leaves out ~/.local/bin, where Claude's own installer puts `claude`.
process.env['PATH'] = [join(homedir(), '.local', 'bin'), process.env['PATH']]
  .filter(Boolean)
  .join(delimiter)

// The server program: its providers are named here and nowhere else in it.
const deps = systemDeps(
  {
    claude: claudeServer(serverRoot(), (program) =>
      agentHost({ claude: { program: () => program } }).runtimeFor('claude', 'default'),
    ),
    codex: codexServer(serverRoot(), dirname(process.execPath), (program) =>
      agentHost({ codex: { command: () => program } }).runtimeFor('codex', {}),
    ),
  },
  serverAgentFolders(dirname(process.argv[1]!)),
)

runServer(process.argv.slice(2), deps).catch((error: Error) => {
  process.stderr.write(`${error.message}\n`)
  process.exit(1)
})
