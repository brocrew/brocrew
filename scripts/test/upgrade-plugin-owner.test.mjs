import { describe, expect, it } from 'vitest'
import { ownerStopped, pluginRoutesRetired } from '../lib/upgrade-plugin-owner.mjs'

const epoch = '11111111-1111-4111-8111-111111111111'
const trace = (source, event, lease = 'old-lease') =>
  `(route) ${event} { source: '${source}', lease: '${lease}', epoch: '${epoch}', event: '${event}' }`

describe('upgrade plugin owner after app quit', () => {
  it('requires every source used by the quitting app to retire', () => {
    const refresh = [trace('a', 'source-refresh'), trace('b', 'source-refresh')]
    const oneRetired = [...refresh, trace('a', 'release-received'), trace('a', 'source-retired')]
    expect(pluginRoutesRetired(oneRetired.join('\n'), epoch).released).toBe(false)
    expect(
      pluginRoutesRetired(
        [...oneRetired, trace('b', 'release-received'), trace('b', 'source-retired')].join('\n'),
        epoch,
      ).released,
    ).toBe(true)
    expect(
      pluginRoutesRetired([...oneRetired, trace('b', 'source-retired')].join('\n'), epoch).released,
    ).toBe(true)
    expect(
      pluginRoutesRetired([...oneRetired, trace('c', 'source-refresh', 'other')].join('\n'), epoch)
        .released,
    ).toBe(false)
  })

  it('requires a stopped record for the same owner epoch', () => {
    const owner = { version: 1, epoch, phase: 'stopped' }
    expect(ownerStopped(owner, { epoch, reason: 'released' }, epoch)).toBe(true)
    expect(ownerStopped({ ...owner, phase: 'accepting' }, { epoch, reason: 'released' }, epoch)).toBe(
      false,
    )
    expect(ownerStopped(owner, { epoch: 'another', reason: 'released' }, epoch)).toBe(false)
    expect(ownerStopped(owner, { epoch, reason: 'shutdown' }, epoch)).toBe(false)
  })
})
