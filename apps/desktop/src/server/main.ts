import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
// The wire initialises Zod before the provider's MCP schemas use its constructors.
import { runAgentHost, agentHostRoot, systemDeps } from './command'
import { codexAgentHostProvider } from '@brobot2/runtime/codex'
import { claudeAgentHostProvider } from '@brobot2/runtime/claude'
import { agentHost } from '@brobot2/runtime/host'
import { LOOKED_UP_DOCUMENTS } from '@brobot2/shared/remote-server'
import { agentHostFolders } from './agent-folders'
import { serverKeptRules } from './kept-rules'

// A user service's PATH leaves out ~/.local/bin, where Claude's own installer puts `claude`.
process.env['PATH'] = [join(homedir(), '.local', 'bin'), process.env['PATH']]
  .filter(Boolean)
  .join(delimiter)

// The agent host: its providers are named here and nowhere else in it.
const deps = systemDeps(
  {
    claude: claudeAgentHostProvider(agentHostRoot(), (program) =>
      agentHost({
        claude: {
          program: () => program,
          readableFolders: [join(dirname(process.argv[1]!), LOOKED_UP_DOCUMENTS)],
        },
      }).runtimeFor('claude', 'default'),
    ),
    codex: codexAgentHostProvider(agentHostRoot(), dirname(process.execPath), (program) =>
      agentHost({ codex: { command: () => program } }).runtimeFor('codex', {}),
    ),
  },
  agentHostFolders(dirname(process.argv[1]!)),
  serverKeptRules(dirname(process.argv[1]!)),
)

runAgentHost(process.argv.slice(2), deps).catch((error: Error) => {
  process.stderr.write(`${error.message}\n`)
  process.exit(1)
})
