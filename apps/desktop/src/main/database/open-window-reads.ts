import { WindowIncidentReads } from '../db/window-incident-reads'
import { WindowReadCache, type WindowReadHost } from '../db/window-read-cache'
import { WindowRoutingReads } from '../db/window-routing-reads'

/**
 * Storage's window read machinery for one host, built in one place: the routing snapshot and the
 * incident snapshot a composition consults, and the cache that reads them off the worker. The
 * incident snapshot samples the same writer the cache does.
 */
export function openWindowReads(host: WindowReadHost): {
  readonly routing: WindowRoutingReads
  readonly incidents: WindowIncidentReads
  readonly cache: WindowReadCache
} {
  const cache = new WindowReadCache(host)
  return {
    routing: new WindowRoutingReads(),
    incidents: new WindowIncidentReads(
      () => cache.sample({ kind: 'routes' }),
      () => host.limitsWriterStamp()?.() ?? null,
    ),
    cache,
  }
}
