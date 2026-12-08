import type { ProcessIdentity } from './sharedLock.js'
import type { SharedCloseTarget } from './sharedTypes.js'
import { sharedLeaseHandle } from './profileUsage.js'

interface ForeignLease extends ProcessIdentity {
  token: string
  runId: string
}
interface ForeignRecord {
  id: string
  name: string
  lease?: ForeignLease
}
interface ForeignCloseDeps<R extends { profiles: P[] }, P extends ForeignRecord> {
  runId: string
  read(): R
  supported(profile: P, registry: R): boolean
  sharedDir(name: string): string
  leaseRelease(name: string, lease: NonNullable<P['lease']>): (timeout?: number) => void
}

/** A profile whose Chrome another workspace holds, rechecked against the registry at every step. */
export function foreignCloseTarget<R extends { profiles: P[] }, P extends ForeignRecord>(
  deps: ForeignCloseDeps<R, P>,
  name: string,
): SharedCloseTarget | undefined {
  const registry = deps.read()
  const profile = registry.profiles.find((record) => record.name === name)
  const lease = profile?.lease
  if (!profile || !lease || lease.runId === deps.runId || !deps.supported(profile, registry)) return
  const dir = deps.sharedDir(name)
  const handle = sharedLeaseHandle(() => dir, deps.leaseRelease(name, lease))
  return {
    dir,
    owner: { pid: lease.pid, birth: lease.birth },
    current() {
      const currentRegistry = deps.read()
      const current = currentRegistry.profiles.find((record) => record.id === profile.id)
      return (
        current?.name === name &&
        current.lease?.token === lease.token &&
        current.lease.runId === lease.runId &&
        deps.supported(current, currentRegistry)
      )
    },
    async release(signal) {
      return handle.releaseAfterExit
        ? handle.releaseAfterExit(signal, 'confirmed')
        : handle.release('confirmed') !== false
    },
  }
}
