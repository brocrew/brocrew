import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buildPluginSupervisor } from '../../../scripts/build-plugin-supervisor.mjs'

// The plugin service ships as one CommonJS bundle, where esbuild leaves `import.meta` empty. Code
// that finds a file beside its own module that way throws there, as Windows job recovery did: every
// start after a stopped service then refused, and Try again never recovered.
it('the bundled plugin service locates no file through import.meta', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'brocrew-supervisor-bundle-'))
  try {
    const out = join(folder, 'entry.cjs')
    await buildPluginSupervisor(out)
    expect(await readFile(out, 'utf8')).not.toMatch(/\bimport_meta\d*\b/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 60_000)
