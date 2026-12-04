/**
 * The plugin service across a packaged upgrade. ⚑ It outlives the app on purpose: after the last app
 * releases it, it stays up for an idle grace so that the next launch rejoins it. So a quit leaves it
 * stopped or idle, and the run ends it once, after its last quit.
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { until } from '../update-rehearsal-app.mjs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** What an owner record says: `idle` is a service waiting out its grace. */
export function pluginOwnerQuiescence(value) {
  if (value === null) return 'not-exercised'
  if (value?.version !== 1 || typeof value.epoch !== 'string' || !UUID.test(value.epoch))
    return 'not-stopped'
  if (value.phase === 'stopped') return 'stopped'
  return value.phase === 'accepting' ? 'idle' : 'not-stopped'
}

const readRecord = (root, name) => JSON.parse(readFileSync(join(root, 'supervisor', name), 'utf8'))

/** {@link pluginOwnerQuiescence} of the record under the plugin folder `root`. */
export function pluginServiceState(root) {
  try {
    return pluginOwnerQuiescence(readRecord(root, 'owner.json'))
  } catch (error) {
    return error.code === 'ENOENT' ? 'not-exercised' : 'not-stopped'
  }
}

/**
 * The one `stop-if-idle` request, sent by the program the Plugin Review gate sends it with.
 * ⛔ Only a service no app holds says yes.
 */
export async function askThePluginServiceToStop({ repo, root, workspace }) {
  const req = createRequire(join(repo, 'apps', 'desktop', 'package.json'))
  const { build } = req(req.resolve('esbuild', { paths: [req.resolve('vite')] }))
  const folder = mkdtempSync(join(tmpdir(), 'brocrew-service-stop-'))
  try {
    const program = join(folder, 'service-stop.cjs')
    await build({
      entryPoints: [join(repo, 'scripts', 'gates', 'plugin-v2', 'service-stop-entry.ts')],
      outfile: program,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      logLevel: 'error',
    })
    const { stdout } = await promisify(execFile)(process.execPath, [program, root, workspace], {
      timeout: 30_000,
    })
    return JSON.parse(stdout.trim().split('\n').at(-1))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/**
 * End the service a run left under `root`, and say how it ended. ⛔ An idle one is asked and must
 * accept; whether asked or not, it must record `stopped` within `within` ms.
 */
export async function endThePluginService({ root, ask, within }) {
  const before = pluginServiceState(root)
  if (before === 'not-exercised') return { ok: true, how: 'it was never started' }
  if (before === 'idle') {
    const reply = await ask()
    if (reply?.stopping !== true) return { ok: false, how: 'it refused the stop request', reply }
  }
  const stopped = await until(() => pluginServiceState(root) === 'stopped' || null, within)
  if (!stopped)
    return {
      ok: false,
      how:
        before === 'idle'
          ? 'it accepted the stop request and did not stop within the bound'
          : 'it did not stop within the bound',
    }
  return {
    ok: true,
    how:
      before === 'idle'
        ? 'stopped on request'
        : `stopped without being asked (${readRecord(root, 'owner-stop.json').reason})`,
  }
}
