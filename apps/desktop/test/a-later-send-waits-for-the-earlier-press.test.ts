import { afterEach, expect, it, vi } from 'vitest'
import { aServiceWorld } from './helpers/a-service-world'
import { footerCandidateReads } from './helpers/snapshot-window-reads'
import { latch } from './helpers/held-operation'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const world of worlds.splice(0)) await world.cleanUp()
})

it('keeps two immediate Sends in press order when the first footer read finishes last', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('fictional', 'normal')
  const entered = latch()
  const release = latch()
  const reads = footerCandidateReads(world.store, world.db)
  let first = true
  const host = world.aHost({
    ...reads,
    windowReader: {
      async read(query, signal) {
        const result = await reads.windowReader!.read(query, signal)
        if (query.kind === 'turn-block-candidates' && first) {
          first = false
          entered.open()
          await release.promise
        }
        return result
      },
      close: () => reads.windowReader!.close(),
    },
  })
  const conversation = await world.aPersonOpens(host, 'fictional')
  const earlier = host.send(conversation, 'First press', world.window)
  let later: Promise<unknown> | undefined
  try {
    await entered.promise
    later = host.send(conversation, 'Second press', world.window)
    await later
  } finally {
    release.open()
    await Promise.all([earlier, later])
  }
  await expect.poll(() => world.sent.filter((one) => one.as === 'fictional').length).toBe(2)
  expect(
    world.sent
      .filter((one) => one.as === 'fictional')
      .map((one) => withoutWhatThisAppAdds(one.words)),
  ).toEqual(['First press', 'Second press'])
})
