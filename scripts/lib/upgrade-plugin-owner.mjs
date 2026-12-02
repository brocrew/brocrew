import { pluginOwnerQuiescence } from './upgrade-path.mjs'

/** A quit retires every route served to that app process, even while the owner stays warm. */
export function pluginRoutesRetired(log, pid, epoch) {
  const active = new Set()
  let releases = 0
  for (const line of log.split('\n')) {
    if (!line.includes(`process: '${pid}'`) || !line.includes(`epoch: '${epoch}'`)) continue
    const source = /source: '([^']+)'/.exec(line)?.[1]
    if (line.includes("event: 'source-refresh'") && source) active.add(source)
    if (line.includes("event: 'source-retired'") && source) active.delete(source)
    if (line.includes("event: 'release-received'")) releases++
  }
  return { released: releases > 0 && active.size === 0, releases, active: active.size }
}

export function ownerStopped(record, stop, epoch) {
  return (
    pluginOwnerQuiescence(record) === 'stopped' &&
    record.epoch === epoch &&
    stop?.epoch === epoch
  )
}
