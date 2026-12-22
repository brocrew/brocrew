import { afterEach, expect, it, vi } from 'vitest'
import { openWindowReads } from '../src/main/database/open-window-reads'
import { WindowReadCache } from '../src/main/database/window-read-cache'

/**
 * One checkpoint read offers at most a bounded number of answer bytes. A large workspace's first
 * checkpoint needs several, and a relaunch before they are all kept folds the rest again (card 1619),
 * so a read that stopped at the bound is followed at once by the next, and the usual cadence
 * resumes when one offers less.
 */

afterEach(() => {
  vi.restoreAllMocks()
})

const host = {} as unknown as Parameters<typeof openWindowReads>[0]
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 50))

it('keeps reading the checkpoint at once while each read stops at the bound, then waits for the cadence', async () => {
  const more = [true, true, false, true]
  const keep = vi
    .spyOn(WindowReadCache.prototype, 'keepCheckpoint')
    .mockImplementation(async () => more.shift() ?? false)
  const reads = openWindowReads(host)

  reads.startCheckpointing()
  await vi.waitFor(() => expect(keep).toHaveBeenCalledTimes(3))
  await aMoment()
  expect(keep).toHaveBeenCalledTimes(3)
  reads.stopCheckpointing()
})

it('a stop during a read that stopped at the bound starts no further read', async () => {
  let finish: (more: boolean) => void = () => {}
  const keep = vi
    .spyOn(WindowReadCache.prototype, 'keepCheckpoint')
    .mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)))
  const reads = openWindowReads(host)

  reads.startCheckpointing()
  await vi.waitFor(() => expect(keep).toHaveBeenCalledTimes(1))
  reads.stopCheckpointing()
  finish(true)
  await aMoment()
  expect(keep).toHaveBeenCalledTimes(1)
})
