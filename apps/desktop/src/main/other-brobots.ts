import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import {
  readWindowsProcessTable,
  windowsProcessTableCommand,
  windowsProcessTableScript,
} from '@brobot2/shared/windows-process-table'

/**
 * Counts lines of `listing` (`<pid> <command line>`) except own pids and Electron
 * helpers (`--type=`). Lines are not matched by path: PowerShell writes in the console's
 * code page, so a path with letters outside it would not match the one Node holds. A line
 * whose command line is empty still counts, so a process that cannot be inspected is
 * treated as a workspace.
 */
export function otherBroBotsIn(listing: string, own: ReadonlySet<number>): number {
  let count = 0
  for (const line of listing.split(/\r?\n/)) {
    const match = /^\s*(\d+)(?:\s+(.*))?$/.exec(line)
    if (match === null) continue
    if (own.has(Number(match[1])) || (match[2] ?? '').includes('--type=')) continue
    count += 1
  }
  return count
}

/** The command that lists the processes named like `executable`, as `<pid> <command line>` lines. */
export function listingCommand(executable: string): {
  readonly file: string
  readonly args: readonly string[]
} {
  const name = win32.basename(executable).replace(/'/g, "''")
  return windowsProcessTableCommand(
    windowsProcessTableScript('ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }', {
      filter: `Name='${name}'`,
    }),
  )
}

/**
 * null when the listing fails. updates.ts treats null as no other workspace, so
 * PowerShell gets no timeout that a slow PC could hit.
 */
export function otherBroBotsRunning(
  executable: string,
  own: ReadonlySet<number>,
): Promise<number | null> {
  if (process.platform === 'darwin') {
    return macAppProcesses(executable).then(
      (pids) => pids.filter((pid) => !own.has(pid)).length,
      () => null,
    )
  }
  const command = listingCommand(executable)
  return new Promise((resolve) => {
    readWindowsProcessTable(command, { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : otherBroBotsIn(String(stdout), own))
    })
  })
}

export function macAppProcessesIn(listing: string, executable: string): number[] {
  return listing.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line)
    return match !== null && match[2]!.trim() === executable ? [Number(match[1])] : []
  })
}

/** macOS lists the executable separately from arguments, so spaces in workspace paths do not matter. */
export function macAppProcesses(executable: string): Promise<number[]> {
  return new Promise((resolve, reject) => {
    execFile(
      '/bin/ps',
      ['-axo', 'pid=,comm='],
      { maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(error)
        else resolve(macAppProcessesIn(String(stdout), executable))
      },
    )
  })
}
