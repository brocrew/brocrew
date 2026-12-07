import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { blocking } from '../blockingStep.js'
import {
  browserProcessesOf,
  parseCimRows,
  BROWSER_EXE,
  WINDOWS_LIST_SCRIPT,
  realRun,
} from '../browser/processes.js'

export type ChromeState = 'ended' | 'live' | 'unknown'
export const PROCESS_LIST_TIMEOUT_MS = 10000
const listingCommand = (win: boolean): [string, string[]] =>
  win
    ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LIST_SCRIPT]]
    : ['ps', ['-axo', 'pid=,command=']]

export function readChromeProcessList(signal: AbortSignal): Promise<string | null> {
  const [file, args] = listingCommand(process.platform === 'win32')
  return realRun(file, args, signal).catch(() => null)
}

/** A successful complete process listing AND absent native lock is required for an ended proof.
 * Inspection errors and a native lock with no provable owner remain unknown. */
export function inspectChrome(
  dir: string,
  inspection: { platform?: NodeJS.Platform; list?: () => string | null } = {},
): ChromeState {
  try {
    const win = (inspection.platform ?? process.platform) === 'win32'
    const [file, args] = listingCommand(win)
    const text = inspection.list
      ? inspection.list()
      : blocking('process-list', () =>
          execFileSync(
            file,
            args,
            // These synchronous lease and migration callers cannot handle Stop while the child
            // runs. Bound that blockage. A failed listing leaves the lease and files in place.
            {
              encoding: 'utf8',
              timeout: PROCESS_LIST_TIMEOUT_MS,
              maxBuffer: 16 * 1024 * 1024,
              windowsHide: true,
            },
          ),
        )
    if (!text?.trim()) return 'unknown'
    let listing: string
    if (win) {
      const processes = parseCimRows(text)
      if (!processes?.length) return 'unknown'
      // CIM withholds command lines for system/other-user processes. A name can identify a
      // non-browser; an unreadable browser or unidentified row never proves Chrome has ended.
      if (
        processes.some(
          (p) => !p.command && (!p.name || BROWSER_EXE.test(path.win32.basename(p.name))),
        )
      )
        return 'unknown'
      listing = processes
        .filter((p) => p.command)
        .map((p) => `${p.pid} ${p.command.replace(/\s+/g, ' ')}`)
        .join('\n')
    } else {
      listing = text
      const rows = listing.split(/\r?\n/).filter((line) => line.trim())
      if (!rows.length || rows.some((line) => !/^\s*\d+\s+\S/.test(line))) return 'unknown'
    }
    if (browserProcessesOf(listing, dir, win ? 'win32' : process.platform).length) return 'live'
    const normalized = win ? listing.toLowerCase() : listing
    const target = win ? dir.toLowerCase() : dir
    // Readable commands are checked without guessing the browser executable name. Any process
    // mentioning the exact profile directory keeps it excluded, including wrappers and renamed Chrome.
    if (normalized.includes(target)) return 'unknown'
    for (const name of ['SingletonLock', 'lockfile']) {
      try {
        fs.lstatSync(path.join(dir, name))
        if (win && name === 'lockfile') {
          const fd = fs.openSync(path.join(dir, name), 'r+')
          fs.closeSync(fd)
          continue
        }
        if (!win && name === 'SingletonLock') {
          const target = fs.readlinkSync(path.join(dir, name))
          const match = /-(\d+)$/.exec(target)
          if (match) {
            try {
              process.kill(Number(match[1]), 0)
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code === 'ESRCH') continue
            }
          }
        }
        return 'unknown'
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return 'unknown'
      }
    }
    return 'ended'
  } catch {
    return 'unknown'
  }
}
