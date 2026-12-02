import { inspectChrome, readChromeProcessList, type ChromeState } from './chromeLiveness.js'
import type { Liveness, ProcessIdentity } from './sharedLock.js'

interface Reservation {
  name: string
  lease: ProcessIdentity & { token: string }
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
