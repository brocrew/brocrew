import { afterEach, expect, it, vi } from 'vitest'
import * as chromeLiveness from '../src/profiles/chromeLiveness.js'
import { endedProfileLeases } from '../src/profiles/profileUsage.js'
import type { Liveness } from '../src/profiles/sharedLock.js'

afterEach(() => vi.restoreAllMocks())

const reservations = [
  { name: 'fern', lease: { pid: 314159, birth: 'fern-owner', token: 'fern-lease' } },
  { name: 'cedar', lease: { pid: 314160, birth: 'cedar-owner', token: 'cedar-lease' } },
]

it('lists Chrome after all owners have been observed and preserves a late orphan', async () => {
  const cedar = Promise.withResolvers<Liveness>()
  let cedarChrome = false
  const listing = vi
    .spyOn(chromeLiveness, 'readChromeProcessList')
    .mockImplementation(async () => (cedarChrome ? 'cedar-running' : 'no-chrome'))
  vi.spyOn(chromeLiveness, 'inspectChrome').mockImplementation((dir, inspection) =>
    dir === 'cedar' && inspection?.list?.() === 'cedar-running' ? 'live' : 'ended',
  )
  const checking = endedProfileLeases(
    reservations,
    {
      dirOf: (name) => name,
      ownerState: (owner) => (owner.pid === 314159 ? 'gone' : cedar.promise),
    },
    new AbortController().signal,
  )
  await Promise.resolve()
  expect(listing).not.toHaveBeenCalled()
  cedarChrome = true
  cedar.resolve('gone')
  expect(await checking).toEqual(new Set(['fern-lease']))
  expect(listing).toHaveBeenCalledOnce()
})

it('leaves an unreadable directory reserved and still reports the other observation', async () => {
  const ended = await endedProfileLeases(
    reservations,
    {
      dirOf: (name) => {
        if (name === 'fern') throw new Error('fictional directory lookup failed')
        return name
      },
      ownerState: () => 'gone',
      chromeState: () => 'ended',
    },
    new AbortController().signal,
  )
  expect(ended).toEqual(new Set(['cedar-lease']))
})
