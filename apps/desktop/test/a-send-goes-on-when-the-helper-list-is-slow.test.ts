import { afterEach, expect, it, vi } from 'vitest'
import { acceptedGive, aServiceWorld } from './helpers/a-service-world'
import { footerCandidateReads } from './helpers/snapshot-window-reads'
import { pollUntil } from './helpers/test-timing'
import { TURN_BLOCK_WORDS } from '../src/main/runtime/what-this-app-adds-to-a-turn'
import { whatThisAppAdded } from './lib/what-this-app-adds'

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const world of worlds.splice(0)) await world.cleanUp()
})

/**
 * The list of helpers in a turn block is read before the words go to the provider. A read of it
 * that is held back for as long as the test likes must not hold the Send: it waits two seconds,
 * goes with the incomplete block, and asks the reader nothing more.
 */
it('a Send goes on once the helper list is slow, asks the reader nothing more, and says only less', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('giver', 'normal')
  world.anAgent('helper', 'normal')
  const reads = footerCandidateReads(world.store, world.db)
  const asked: (readonly string[])[] = []
  let holding = false
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const host = world.aHost({
    ...reads,
    windowReader: {
      async read(query, signal) {
        if (holding && query.kind === 'pieces-given') {
          asked.push(query.givers)
          await held
        }
        return reads.windowReader!.read(query, signal)
      },
      close: () => reads.windowReader!.close(),
    },
  })
  // A giver with a helper holding open work: once the giver's own list is read, the helper's would
  // be asked for next.
  const giver = await world.aPersonOpens(host, 'giver')
  acceptedGive(await world.gives(host, giver, 'helper'))
  await pollUntil(
    () => world.sent.some((one) => one.as === 'helper'),
    'the helper to be handed its brief',
  )
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  let answered = false
  try {
    holding = true
    const sending = host.send(giver, 'Go on without the list', world.window).then(() => {
      answered = true
    })
    await pollUntil(() => asked.length > 0, 'the helper list to be asked for')
    // The read is held back and stays so: the Send is answered by the limit, not by the read.
    await pollUntil(() => answered, 'the Send to go on', { timeoutMs: 6_000 })
    await sending
    await pollUntil(
      () => world.sent.some((one) => one.words.includes('Go on without the list')),
      'the words to reach the provider',
    )
    const words = world.sent.find((one) => one.words.includes('Go on without the list'))!.words
    // The agent is told less, and nothing false: the helpers give way to the pointer, and it is not
    // told that nobody waits on it.
    expect(whatThisAppAdded(words)).toContain('list_tasks shows the work you gave.')
    expect(words).not.toContain(TURN_BLOCK_WORDS.helpersHeading)
    expect(words).not.toContain(TURN_BLOCK_WORDS.nobody)
    // The held read ends after the limit: the helper's list, which would be asked for next, is not.
    release()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(asked).toEqual([[giver]])
    expect(
      warned.mock.calls.filter((call) =>
        String(call[0]).startsWith(`turn block limit passed for ${giver} after 1 reads`),
      ),
    ).toHaveLength(1)
  } finally {
    release()
  }
})
