import { describe, expect, it } from 'vitest'
import { ownerStopped, pluginRoutesRetired } from '../lib/upgrade-plugin-owner.mjs'

const epoch = '11111111-1111-4111-8111-111111111111'
const trace = (source, event, pid = 42) =>
  `(route) ${event} { source: '${source}', epoch: '${epoch}', process: '${pid}', event: '${event}' }`

describe('upgrade plugin owner after app quit', () => {
  it('requires every source used by the quitting app to retire', () => {
    const refresh = [trace('a', 'source-refresh'), trace('b', 'source-refresh')]
    const oneRetired = [...refresh, trace('a', 'release-received'), trace('a', 'source-retired')]
    expect(pluginRoutesRetired(oneRetired.join('\n'), 42, epoch).released).toBe(false)
    expect(
      pluginRoutesRetired(
        [...oneRetired, trace('b', 'release-received'), trace('b', 'source-retired')].join('\n'),
        42,
        epoch,
      ).released,
    ).toBe(true)
    expect(pluginRoutesRetired(oneRetired.join('\n'), 43, epoch).released).toBe(false)
  })

  it('requires a stopped record for the same owner epoch', () => {
    const owner = { version: 1, epoch, phase: 'stopped' }
    expect(ownerStopped(owner, { epoch }, epoch)).toBe(true)
    expect(ownerStopped({ ...owner, phase: 'accepting' }, { epoch }, epoch)).toBe(false)
    expect(ownerStopped(owner, { epoch: 'another' }, epoch)).toBe(false)
  })
})
