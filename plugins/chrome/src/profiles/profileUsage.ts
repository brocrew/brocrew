import { setTimeout as delay } from 'node:timers/promises'
import {
  inspectChrome,
  PROCESS_LIST_TIMEOUT_MS,
  readChromeProcessList,
  type ChromeState,
} from './chromeLiveness.js'
import type { Liveness, ProcessIdentity } from './sharedLock.js'
import { SharedRegistryBusyError } from './sharedLock.js'
import type { SharedLeaseHandle } from './sharedTypes.js'

interface Reservation {
  name: string
  lease: ProcessIdentity & { token: string }
}

export function sharedLeaseHandle(
  dir: () => string,
  publish: (timeout?: number) => void,
  chromeState?: (dir: string) => ChromeState,
): SharedLeaseHandle {
  const mac = process.platform === 'darwin'
  let released = false
  const finish = (timeout?: number) => {
    if (!released) publish(timeout)
    released = mac
    return true
  }
  const release: SharedLeaseHandle['release'] = (exit) =>
    released ||
    ((exit === 'confirmed' || (chromeState ?? inspectChrome)(dir()) === 'ended') && finish())
  if (!mac) return { release }
  return {
    release,
    async releaseAfterExit(signal, exit) {
      let ended = exit === 'confirmed'
      while (!released && !signal.aborted) {
        if (!ended) {
          const folder = dir()
          const budget = AbortSignal.any([signal, AbortSignal.timeout(PROCESS_LIST_TIMEOUT_MS)])
          const listing = chromeState ? null : await readChromeProcessList(budget)
          const state = chromeState?.(folder) ?? inspectChrome(folder, { list: () => listing })
          ended = state === 'ended'
        }
        if (ended && !signal.aborted) {
          try {
            return finish(0)
          } catch (error) {
            if (!(error instanceof SharedRegistryBusyError)) throw error
          }
        }
        if (!released && !signal.aborted)
          await delay(250, undefined, { signal, ref: false }).catch(() => undefined)
      }
      return released
    },
  }
}

export async function endedProfileLeases(
  reservations: Reservation[],
  deps: {
    dirOf: (name: string) => string
    ownerState: (owner: ProcessIdentity, signal: AbortSignal) => Liveness | Promise<Liveness>
    chromeState?: (dir: string) => ChromeState
  },
  signal: AbortSignal,
): Promise<Set<string>> {
  const checks = new Map<string, Liveness | Promise<Liveness>>()
  const departed = await Promise.all(
    reservations.map(async (reservation) => {
      const { lease } = reservation
      const key = `${lease.pid}:${lease.birth}`
      const check = checks.get(key) ?? deps.ownerState(lease, signal)
      checks.set(key, check)
      return (await check) === 'gone' ? reservation : undefined
    }),
  )
  const candidates = departed.filter((reservation) => reservation !== undefined)
  const ended = new Set<string>()
  if (!candidates.length || signal.aborted) return ended
  // The snapshot must follow all owner observations. A departing owner might have just launched.
  const processes = deps.chromeState ? null : await readChromeProcessList(signal)
  if (signal.aborted) return ended
  for (const { name, lease } of candidates) {
    try {
      const dir = deps.dirOf(name)
      const state = deps.chromeState?.(dir) ?? inspectChrome(dir, { list: () => processes })
      if (state === 'ended') ended.add(lease.token)
    } catch {
      // An unreadable profile is still reserved. The other observations remain useful.
    }
  }
  return ended
}
