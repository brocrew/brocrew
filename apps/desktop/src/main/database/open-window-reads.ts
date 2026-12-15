import { errorMessage } from '@brobot2/runtime/wire-values'
import { WindowIncidentReads } from '../db/window-incident-reads'
import { WindowRoutingReads } from '../db/window-routing-reads'
import { WindowReadCache, type ListingReadFloor, type WindowReadHost } from './window-read-cache'
import type { WindowReadResult } from './window-read-protocol'
import {
  WINDOW_CHECKPOINT_EVERY_MS,
  WINDOW_CHECKPOINT_FIRST_MS,
  WindowReadMissed,
  WindowReadUnavailable,
} from './window-reads'

/** One host's worker, scoped reads and checkpoint lifecycle. */
export function openWindowReads(host: WindowReadHost & { invalidateListing(): void }) {
  const cache = new WindowReadCache(host)
  const routing = new WindowRoutingReads()
  const incidents = new WindowIncidentReads(
    () => cache.sample({ kind: 'routes' }),
    () => host.limitsWriterStamp()?.() ?? null,
  )
  let checkpointTimer: ReturnType<typeof setTimeout> | undefined

  async function readForWindow<T>(
    answer: (floor?: ListingReadFloor & { refresh: boolean }) => T,
    kind: 'routes' | 'listing' = 'routes',
  ): Promise<T> {
    if (host.windowReader() === undefined) {
      host.checkCommitted()
      return answer()
    }
    if (host.closed()) throw new WindowReadUnavailable()
    const compose = (result: WindowReadResult, floor?: ListingReadFloor, refresh = false): T => {
      if (result.kind !== kind || (result.kind !== 'routes' && result.kind !== 'listing'))
        throw new WindowReadMissed('worker-gone')
      if (refresh) host.invalidateListing()
      try {
        return routing.run(result, () =>
          answer(floor === undefined ? undefined : { ...floor, refresh }),
        )
      } finally {
        if (refresh) host.invalidateListing()
      }
    }
    return cache.withSlot(() => cache.query({ kind }, compose))
  }

  /** Compose incident facts from the worker snapshot; a failed read stays failed. */
  async function incidentsForWindow<T>(compose: () => T): Promise<T> {
    if (host.closed()) throw new WindowReadUnavailable()
    if (host.windowReader() === undefined) return incidents.run(compose)
    return cache.withSlot(() =>
      cache.query({ kind: 'incidents' }, (result) => {
        if (result.kind !== 'incidents') throw new WindowReadMissed('worker-gone')
        return routing.run(result.routing, () => incidents.run(compose, result))
      }),
    )
  }

  async function keepCheckpoint(): Promise<void> {
    try {
      await cache.keepCheckpoint()
    } catch (error) {
      console.warn(`runtime host could not keep the window checkpoint: ${errorMessage(error)}`)
    }
  }

  function scheduleCheckpoint(after: number): void {
    checkpointTimer = setTimeout(() => {
      scheduleCheckpoint(WINDOW_CHECKPOINT_EVERY_MS)
      void keepCheckpoint()
    }, after)
    checkpointTimer.unref?.()
  }

  return {
    routing,
    incidents,
    cache,
    readForWindow,
    incidentsForWindow,
    /** Called after the first window load, then the timer keeps folds at the existing cadence. */
    startCheckpointing: () => scheduleCheckpoint(WINDOW_CHECKPOINT_FIRST_MS),
    stopCheckpointing: () => clearTimeout(checkpointTimer),
  }
}
