import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SCRIPTS = join(import.meta.dirname, '..')

/**
 * A live script's source, as the tests that read it need it. `ui-live-smoke.mjs` is an entry plus
 * the modules in `scripts/ui-live-smoke/`, so its source is all of them, the entry first.
 */
export function liveScriptSource(name) {
  const entry = readFileSync(join(SCRIPTS, name), 'utf8')
  if (name !== 'ui-live-smoke.mjs') return entry
  const modules = join(SCRIPTS, 'ui-live-smoke')
  const parts = readdirSync(modules)
    .filter((file) => file.endsWith('.mjs'))
    .sort()
    .map((file) => readFileSync(join(modules, file), 'utf8'))
  return [entry, ...parts].join('\n')
}
