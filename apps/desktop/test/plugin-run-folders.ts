import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** A fictional run folder in `runs` whose guardian recorded its exit; returns its run id. */
export async function exitedRun(runs: string, exited = true, runId: string = randomUUID()) {
  const run = join(runs, runId)
  await mkdir(run, { recursive: true, mode: 0o700 })
  await writeFile(
    join(run, 'exit.json'),
    JSON.stringify({
      format: 1,
      runId,
      pluginId: 'fictional',
      releaseDigest: 'f'.repeat(64),
      guardianPid: 404941,
      groups: [],
      exited,
    }),
    { mode: 0o600 },
  )
  return runId
}

/**
 * A fictional run folder under plugin root `root` whose guardian recorded these process groups and
 * no exit; returns the folder.
 */
export async function recordedRun(root: string, groups: [number, string][]) {
  const runId = randomUUID()
  const run = join(root, 'host/runs', runId)
  await mkdir(run, { recursive: true, mode: 0o700 })
  await writeFile(
    join(run, 'process.json'),
    JSON.stringify({
      format: 1,
      runId,
      pluginId: 'fictional',
      releaseDigest: 'f'.repeat(64),
      guardianPid: 404941,
      groups,
    }),
    { mode: 0o600 },
  )
  return run
}

/**
 * Writes a reboot certificate naming these runs into a plugin root, as an earlier build kept one,
 * or torn so that it can't be read.
 */
export async function rebootCertificate(root: string, runIds: string[], torn = false) {
  const certificates = join(root, 'supervisor/reboot-proofs/certificates')
  await mkdir(certificates, { recursive: true, mode: 0o700 })
  const census = runIds.map((id, index) => ({ id, identity: `1:${index + 10}` }))
  const certificate = {
    format: 1,
    method: 'post-marker-boot-boundary',
    marker: {
      format: 1,
      nonce: randomUUID(),
      epoch: randomUUID(),
      phase: 'blocked',
      binding: {
        root: '/fictional',
        rootIdentity: '1:1',
        fenceIdentity: '1:2',
        hostIdentity: '1:3',
        runsIdentity: '1:4',
      },
      census,
      digest: createHash('sha256').update(JSON.stringify(census)).digest('hex'),
      witness: { kind: 'darwin-boot-session-v1', value: randomUUID() },
    },
    after: { kind: 'darwin-boot-session-v1', value: randomUUID() },
  }
  const path = join(certificates, `${certificate.marker.nonce}.json`)
  await writeFile(path, torn ? '{"torn' : JSON.stringify(certificate), { mode: 0o600 })
  return path
}
