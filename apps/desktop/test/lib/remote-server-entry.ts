// The server program as the install tests run it: the real core with a stand-in provider.
// What the stand-in says, and how many turns it runs, are read from files in the fake server.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runServer, systemDeps } from '../../src/server/command'

const read = (name: string): string | null => {
  const file = join(process.env['HOME']!, '..', name)
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : null
}

const deps = systemDeps({
  codex: {
    readiness: async () =>
      JSON.parse(read('readiness') ?? '{"state":"ready","reason":"Stand-in is ready."}'),
    models: async () => ['stand-in-model'],
  },
})

await runServer(process.argv.slice(2), {
  ...deps,
  running: () => Number(read('running') ?? 0),
  lingerOn: async () => read('linger') === 'yes',
})
