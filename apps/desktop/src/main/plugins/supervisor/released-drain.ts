import { OWNER_LIMITS, type OwnerRecord } from './protocol'
import { SupervisorStorage } from './storage'

const releasedDrains = new Map<string, { epoch: string; since: number }>()

export function releasedDrainStalled(
  storage: SupervisorStorage,
  record: OwnerRecord | null,
  probe: 'live' | 'no-answer' | 'unknown',
): boolean {
  const id = `${storage.rootIdentity}\0${storage.identity}`
  try {
    const stop = storage.readStop()
    if (
      probe !== 'live' ||
      !record ||
      (record.phase !== 'draining' && record.phase !== 'blocked') ||
      stop?.epoch !== record.epoch ||
      stop.reason !== 'released'
    ) {
      releasedDrains.delete(id)
      return false
    }
    const now = performance.now()
    const previous = releasedDrains.get(id)
    if (
      !previous ||
      previous.epoch !== record.epoch ||
      !Number.isFinite(now) ||
      now < previous.since
    ) {
      if (releasedDrains.size >= 64) releasedDrains.delete(releasedDrains.keys().next().value!)
      releasedDrains.set(id, { epoch: record.epoch, since: now })
      return false
    }
    const current = storage.read()
    if (current?.epoch !== record.epoch || current.phase !== record.phase) {
      releasedDrains.delete(id)
      return false
    }
    return now - previous.since >= OWNER_LIMITS.cleanup
  } catch {
    releasedDrains.delete(id)
    return false
  }
}
