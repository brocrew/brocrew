import { lstat, readdir, readFile, rename, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { privateChild } from '../node-host-files'
import { openFileNotThroughALink } from '../private-files'
import { stopGroups } from '../../../../resources/plugin-host/process-groups.mjs'
import { writeReceipt } from '../../../../resources/plugin-host/receipts.mjs'
import { recoverWindowsJob } from '../../../../resources/plugin-host/windows-job.mjs'

/** The ids of the run folders under `root`. The host creates each before it starts the guardian. */
async function census(root: string): Promise<string[]> {
  if (!(await exists(join(root, 'host')))) return []
  const host = await privateChild(root, 'host', false)
  if (!(await exists(join(host, 'runs')))) return []
  const runs = await privateChild(host, 'runs', false)
  const result: string[] = []
  for (const entry of await readdir(runs, { withFileTypes: true })) {
    // Only UUID names are runs; other names (.DS_Store, .removing-*) are skipped.
    if (!z.uuid().safeParse(entry.name).success) continue
    if (!entry.isDirectory()) throw new Error('Invalid run history')
    await privateChild(runs, entry.name, false)
    result.push(entry.name)
  }
  return result
}

const receipt = z.object({
  format: z.literal(1),
  runId: z.uuid(),
  pluginId: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  releaseDigest: z.string().regex(/^[a-f0-9]{64}$/),
  guardianPid: z.number().int().min(2),
  groups: z.array(z.tuple([z.number().int().min(2), z.string().min(1).max(256)])).max(1024),
  exited: z.literal(true),
})
async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Written before the guardian reports the group the host admits. */
const processRecord = receipt.omit({ exited: true }).extend({
  groups: receipt.shape.groups.min(1),
})
const assignedJob = z.object({
  runId: z.uuid(),
  state: z.literal('assigned-ready'),
  job: z.object({ name: z.string() }),
})

async function readRunFile<S extends z.ZodType<{ runId: string }>>(
  root: string,
  runId: string,
  name: string,
  schema: S,
): Promise<z.infer<S> | undefined> {
  try {
    const file = await openFileNotThroughALink(
      join(root, 'host/runs', runId, name),
      constants.O_RDONLY | constants.O_NONBLOCK,
    )
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024 || stat.size === 0)
        return undefined
      const value = schema.parse(JSON.parse(await file.readFile('utf8')))
      return value.runId === runId ? value : undefined
    } catch {
      return undefined
    } finally {
      await file.close()
    }
  } catch {
    return undefined
  }
}

async function hasExitReceipt(root: string, runId: string): Promise<boolean> {
  return (await readRunFile(root, runId, 'exit.json', receipt)) !== undefined
}

/**
 * With no process.json the server was never admitted (the guardian writes it before the host
 * can admit), so no plugin code ran, and none can: the host that admits belonged to the
 * previous owner, whose fence this start holds. The exit receipt stops a reused pid from
 * unproving the run.
 */
async function proveRunStopped(
  root: string,
  runId: string,
  jobScripts: string | undefined,
): Promise<boolean> {
  const run = join(root, 'host/runs', runId)
  if (!(await exists(join(run, 'process.json')))) return true
  const record = await readRunFile(root, runId, 'process.json', processRecord)
  if (!record) return false
  if (process.platform === 'win32') {
    const assigned = await readRunFile(root, runId, 'job-ready.json', assignedJob)
    if (
      !assigned ||
      !jobScripts ||
      !(await recoverWindowsJob(
        assigned.job.name,
        await privateChild(root, 'host/keeper'),
        jobScripts,
      ))
    )
      return false
  } else if (!(await stopGroups(new Map(record.groups)))) return false
  try {
    writeReceipt(run, 'exit.json', { ...record, writerPid: process.pid, exited: true })
  } catch {
    // The stop is the proof; without the receipt the next start proves the run again.
  }
  return true
}

const removing = /^\.removing-[0-9a-f-]{36}$/i
const removals = new Set<Promise<void>>()
/** Removals still running. The owner waits for them before it gives up its fence. */
export async function removalsSettled(): Promise<void> {
  await Promise.all(removals)
}
/**
 * A folder is renamed to .removing-* before removal, so a crash leaves a name the census skips.
 * Callers hold the fence.
 */
export function removeProvenRuns(root: string, proven?: ReadonlySet<string>): Promise<void> {
  const work = removeRuns(root, proven)
  removals.add(work)
  void work.finally(() => removals.delete(work))
  return work
}
async function removeRuns(root: string, proven?: ReadonlySet<string>): Promise<void> {
  const runs = join(root, 'host/runs')
  let names: string[]
  try {
    if (!(await exists(runs))) return
    names = await readdir(runs)
  } catch {
    return
  }
  for (const name of names)
    try {
      if (removing.test(name)) await rm(join(runs, name), { recursive: true, force: true })
      else if (
        z.uuid().safeParse(name).success &&
        (proven === undefined || proven.has(name)) &&
        ((await hasExitReceipt(root, name)) ||
          (proven !== undefined && !(await exists(join(runs, name, 'process.json')))))
      )
        await removeRun(runs, name)
    } catch {
      // A failed removal is retried by a later pass; the folder's files still prove the run.
    }
}
async function removeRun(runs: string, name: string): Promise<void> {
  const away = join(runs, `.removing-${name}`)
  await rename(join(runs, name), away)
  await rm(away, { recursive: true, force: true })
}

/**
 * An earlier build proved some runs stopped by a later start of the computer and kept that proof in
 * `supervisor/reboot-proofs`. This build keeps no such proof: the runs a published certificate
 * there names go, and then the folder. Anything that fails leaves the certificates for the next
 * start, and the probe still asks every run that is left. Callers hold the fence.
 */
async function dropRunsAnEarlierBuildProved(root: string): Promise<void> {
  const proofs = join(root, 'supervisor/reboot-proofs')
  const certificates = join(proofs, 'certificates')
  try {
    if (await exists(certificates))
      for (const name of await readdir(certificates)) {
        // A certificate was published under its own id; a `.proof-*` beside it never was.
        const id = name.endsWith('.json') ? name.slice(0, -5) : ''
        if (!z.uuid().safeParse(id).success) continue
        const text = await readFile(join(certificates, name), 'utf8')
        let named: { id?: unknown }[] = []
        try {
          const proof = JSON.parse(text) as {
            marker?: { nonce?: unknown; census?: { id?: unknown }[] }
          }
          if (proof.marker?.nonce === id) named = proof.marker.census ?? []
        } catch {
          // A certificate that can't be read names no run.
        }
        for (const run of named) {
          const runId = z.uuid().safeParse(run.id)
          if (runId.success && (await exists(join(root, 'host/runs', runId.data))))
            await removeRun(join(root, 'host/runs'), runId.data)
        }
      }
    await rm(proofs, { recursive: true, force: true })
  } catch {
    // Tried again at the next start.
  }
}

/**
 * Call while holding the owner fence. The host creates each run folder before it starts the
 * guardian, so the census covers every run that could have processes. A run that can't be proven
 * stopped is asked again at the next start.
 */
export async function previousRunsProvenStopped(
  root: string,
  /** Holds windows-job.ps1, which recovers a recorded Windows job. */
  jobScripts?: string,
): Promise<boolean> {
  try {
    await dropRunsAnEarlierBuildProved(root)
    const covered = await census(root)
    let proven = true
    for (const run of covered)
      if (!(await hasExitReceipt(root, run)) && !(await proveRunStopped(root, run, jobScripts)))
        proven = false
    // With every earlier run proven, their folders can go.
    if (proven) await removeProvenRuns(root, new Set(covered))
    return proven
  } catch {
    return false
  }
}
