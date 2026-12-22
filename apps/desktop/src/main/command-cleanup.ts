import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { isInside } from '@brobot2/shared/paths'
import { PS_ARGS, PS_MAX_BUFFER_BYTES, parseProcessTable, spawnedDescendants } from './process-tree'
import { WORKER_OUTPUT_DIRNAME } from '../shared/storage'

export function workerCommandFolder(userData: string, cwd: string): string | null {
  const root = join(realpathSync.native(userData), WORKER_OUTPUT_DIRNAME)
  const current = realpathSync.native(cwd)
  if (!isInside(root, current, { orSame: false })) return null
  const piece = relative(root, current).split(sep)[0]!
  if (piece === '..') return null
  return join(root, piece)
}

export async function stopWorkerCommands(
  userData: string,
  cwd: string,
  occupied: () => readonly string[] = () => [],
): Promise<void> {
  try {
    const folder = workerCommandFolder(userData, cwd)
    if (folder !== null) {
      await stopCommandsInFolders(
        [folder],
        () => !occupied().some((peer) => workerCommandFolder(userData, peer) === folder),
      )
    }
  } catch (error) {
    console.warn('Worker command cleanup could not inspect its folder:', error)
  }
}

/** How long Quit waits to see what runs under the app before it closes its sessions. */
const SEEING_PROCESSES_MS = 3_000

/**
 * Every process under this app now, to be found again after its sessions close: an agent's shell
 * and its command leave the app's tree when the provider stops, and the folder sweep cannot name
 * them when the conversation ran outside `worker-output`. Never throws; no answer is an empty set.
 */
export async function processesBelowThisApp(): Promise<ReadonlyMap<number, string>> {
  if (process.platform === 'win32') return new Map()
  try {
    const table = await Promise.race([
      listing('ps', PS_ARGS),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), SEEING_PROCESSES_MS).unref()),
    ])
    const below = spawnedDescendants(parseProcessTable(table), process.pid, new Set())
    return new Map(below.map(({ pid, name }) => [pid, name]))
  } catch (error) {
    console.warn('Quit could not list the processes under the app:', error)
    return new Map()
  }
}

export function stopOrphanedCommands(
  userData: string,
  startedBelowTheApp: ReadonlyMap<number, string> = new Map(),
): Promise<void> {
  return stopCommandsInFolders(
    [join(userData, WORKER_OUTPUT_DIRNAME)],
    () => true,
    startedBelowTheApp,
  )
}

/**
 * No timeout here: lsof can take many seconds on a loaded machine, and a cutoff would leave
 * orphans running.
 */
function listing(command: string, args: readonly string[]): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    execFile(command, args, { maxBuffer: PS_MAX_BUFFER_BYTES }, (error, stdout) => {
      if (error && !(error.code === 1 && (command === 'lsof' || stdout === ''))) reject(error)
      else resolve(stdout)
    })
  })
}

let saidLsofIsMissing = false

/**
 * A machine without `lsof` (a slim Linux, for one) lists no folders, so only what ran under this
 * app is ended; `ps` alone names those.
 */
function withoutLsof(error: unknown): string {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  if (!saidLsofIsMissing) {
    saidLsofIsMissing = true
    console.warn(
      'Orphaned agent commands are found by folder only with lsof, which this machine lacks; ' +
        'commands that ran under this app are still ended',
    )
  }
  return ''
}

interface Orphan {
  pid: number
  command: string
  cwd: string
}

async function commandsInFolders(
  folders: readonly string[],
  startedBelowTheApp: ReadonlyMap<number, string>,
): Promise<Map<number, Orphan>> {
  const [directories, table] = await Promise.all([
    folders.length === 0
      ? Promise.resolve('')
      : listing('lsof', ['-a', '-u', String(process.getuid!()), '-d', 'cwd', '-F0pn']).catch(
          withoutLsof,
        ),
    listing('ps', PS_ARGS),
  ])
  const orphans = new Map(
    parseProcessTable(table)
      .filter((row) => row.ppid === 1)
      .map((row) => [row.pid, row]),
  )
  const pids = new Map<number, Orphan>()
  for (const [pid, row] of orphans)
    if (startedBelowTheApp.get(pid) === row.name && pid !== process.pid)
      pids.set(pid, { pid, command: row.name, cwd: '' })
  let pid = 0
  for (const raw of directories.split('\0')) {
    const field = raw.replace(/^\n/, '')
    if (field.startsWith('p')) pid = Number(field.slice(1))
    if (
      field.startsWith('n') &&
      orphans.has(pid) &&
      pid !== process.pid &&
      folders.some((folder) => isInside(folder, field.slice(1)))
    )
      pids.set(pid, { pid, command: orphans.get(pid)!.name, cwd: field.slice(1) })
  }
  return pids
}

function signal(pid: number, value: NodeJS.Signals): void {
  try {
    process.kill(pid, value)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

export async function stopCommandsInFolders(
  folders: readonly string[],
  maySweep: () => boolean = () => true,
  startedBelowTheApp: ReadonlyMap<number, string> = new Map(),
): Promise<void> {
  if (process.platform === 'win32' || (folders.length === 0 && startedBelowTheApp.size === 0))
    return
  try {
    const canonical = folders.flatMap((folder) => {
      try {
        return [realpathSync.native(folder)]
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
    })
    if (canonical.length === 0 && startedBelowTheApp.size === 0) return
    const seen = new Map<number, Orphan>()
    // Re-scanned: ending a shell can orphan the command it was waiting for.
    for (let round = 0; round < 5; round++) {
      const current = await commandsInFolders(canonical, startedBelowTheApp)
      if (!maySweep()) return
      if (current.size === 0) return
      for (const [pid, orphan] of current) {
        const before = seen.get(pid)
        const action =
          before?.cwd === orphan.cwd && before.command === orphan.command ? 'SIGKILL' : 'SIGTERM'
        console.info('Ending orphaned agent command:', { ...orphan, signal: action })
        signal(pid, action)
        seen.set(pid, orphan)
      }
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
    const remaining = await commandsInFolders(canonical, startedBelowTheApp)
    if (remaining.size)
      console.warn('Orphaned agent commands remain after cleanup:', [...remaining.values()])
  } catch (error) {
    console.warn('Orphaned agent command cleanup failed:', error)
  }
}
