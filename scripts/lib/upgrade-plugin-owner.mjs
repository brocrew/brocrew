import { pluginOwnerQuiescence } from './upgrade-path.mjs'

/** A quit retires every route from its one attachment, even while the owner stays warm. */
export function pluginRoutesRetired(log, epoch) {
  const active = new Set()
  const leases = new Set()
  const releases = new Set()
  let retired = 0
  for (const line of log.split('\n')) {
    if (!line.includes(`epoch: '${epoch}'`)) continue
    const source = /source: '([^']+)'/.exec(line)?.[1]
    const lease = /lease: '([^']+)'/.exec(line)?.[1]
    if (!lease) continue
    if (line.includes("event: 'source-refresh'") && source) {
      leases.add(lease)
      active.add(`${lease}:${source}`)
    }
    if (line.includes("event: 'source-retired'") && source) {
      active.delete(`${lease}:${source}`)
      retired++
    }
    if (line.includes("event: 'release-received'")) releases.add(lease)
  }
  return {
    released:
      leases.size === 1 &&
      releases.has([...leases][0]) &&
      retired > 0 &&
      active.size === 0,
    leases: leases.size,
    retired,
    active: active.size,
  }
}

export function ownerStopped(record, stop, epoch) {
  return (
    pluginOwnerQuiescence(record) === 'stopped' &&
    record.epoch === epoch &&
    stop?.epoch === epoch &&
    (stop.reason === 'released' || stop.reason === 'lease-expired')
  )
}
