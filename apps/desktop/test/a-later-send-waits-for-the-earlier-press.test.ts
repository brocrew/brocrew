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
  const { sessionId: conversation } = await host.createSession(
    { provider: 'claude', profileId: 'fictional', cwd: world.folder, approvalMode: 'auto' },
    world.window,
  )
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

for (const path of ['immediate', 'queued'] as const) {
  it.each(['stop', 'changed turn'] as const)(
    `${path} delivery discards its preparation after a %s during the read`,
    async (change) => {
      const world = aServiceWorld()
      worlds.push(world)
      world.anAgent('fictional', 'normal')
      const host = world.aHost(footerCandidateReads(world.store, world.db))
      const { sessionId: conversation } = await host.createSession(
        { provider: 'claude', profileId: 'fictional', cwd: world.folder, approvalMode: 'auto' },
        world.window,
      )
      const entered = latch(),
        release = latch()
      const prepare = host['prepareTurnBlock'].bind(host)
      let first = true
      const useFirst = vi.fn()
      host['prepareTurnBlock'] = async (...args) => {
        const answer = await prepare(...args)
        if (args[0].id !== conversation || !first) return answer
        first = false
        const atUse = answer.atUse.bind(answer)
        answer.atUse = () => {
          useFirst()
          return atUse()
        }
        entered.open()
        await release.promise
        return answer
      }
      let completion: Promise<unknown> = Promise.resolve()
      try {
        if (path === 'queued') {
          await host.pause('pause', world.window)
          await host.queueMessage(conversation, 'Protected input', world.window)
          completion = host.pause('resume', world.window)
        } else completion = host.send(conversation, 'Protected input', world.window)
        await entered.promise
        if (change === 'stop') await host.pause('endProcesses', world.window)
        else {
          const handle = world.handleOf('fictional')
          await handle.send('Competing provider turn')
          await expect.poll(() => handle.status()).toBe('idle')
        }
      } finally {
        release.open()
        await completion
      }
      expect(useFirst).not.toHaveBeenCalled()
      const delivered = () =>
        world.sent.filter((one) => withoutWhatThisAppAdds(one.words) === 'Protected input')
      if (change === 'stop') {
        expect(delivered()).toHaveLength(0)
        await host.pause('resume', world.window)
      }
      await expect.poll(() => delivered().length).toBe(1)
      expect(delivered()).toHaveLength(1)
    },
  )
}
