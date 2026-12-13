// The agent host as the install tests run it: the real core with a stand-in provider.
// What the stand-in says, and how many turns it runs, are read from files in the fake server.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runAgentHost, systemDeps } from '../../src/server/command'

const read = (name: string): string | null => {
  const file = join(process.env['HOME']!, '..', name)
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : null
}

const deps = systemDeps({
  claude: {
    readiness: async () =>
      JSON.parse(read('readiness') ?? '{"state":"ready","reason":"Claude is installed."}'),
    models: async () => ['claude-stand-in-model'],
  },
  codex: {
    readiness: async () => {
      // A first readiness can take minutes on a real server, while it installs its provider.
      await new Promise((resolve) => setTimeout(resolve, Number(read('readiness-wait') ?? 0)))
      return JSON.parse(read('readiness') ?? '{"state":"ready","reason":"Stand-in is ready."}')
    },
    models: async () => ['stand-in-model'],
  },
})

await runAgentHost(process.argv.slice(2), {
  ...deps,
  running: () => Number(read('running') ?? 0),
  lingerOn: async () => read('linger') === 'yes',
})
