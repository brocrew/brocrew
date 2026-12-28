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

/** A giver with a helper holding open work, whose list of helpers is held back once `hold` is called. */
async function aGiverWhoseListIsHeld() {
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
        if (holding && query.kind === 'pieces-given' && query.andTheirHolders === true) {
          asked.push(query.givers)
          await held
        }
        return reads.windowReader!.read(query, signal)
      },
      close: () => reads.windowReader!.close(),
    },
  })
  const giver = await world.aPersonOpens(host, 'giver')
  acceptedGive(await world.gives(host, giver, 'helper'))
  await pollUntil(
    () => world.sent.some((one) => one.as === 'helper'),
    'the helper to be handed its brief',
  )
  return { world, host, giver, asked, hold: () => (holding = true), release }
}

/**
 * The list of helpers in a turn block is read before the words go to the provider. A read of it
 * that is held back for as long as the test likes must not hold the Send: it waits two seconds,
 * goes with the incomplete block, and asks the reader nothing more.
 */
it('a Send goes on once the helper list is slow, asks the reader nothing more, and says only less', async () => {
  const { world, host, giver, asked, hold, release } = await aGiverWhoseListIsHeld()
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  let answered = false
  try {
    hold()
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
    // The agent is told less, and nothing false: it hears that work it gave may be missing,
    // and not that nobody waits on it.
    expect(whatThisAppAdded(words)).toContain(
      'Work you gave may be missing here: list_tasks shows it.',
    )
    expect(words).not.toContain(TURN_BLOCK_WORDS.helpersHeading)
    expect(words).not.toContain(TURN_BLOCK_WORDS.nobody)
    // The held read ends after the limit: nothing more is asked, and no second round begins.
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

it('the assistant’s words never wait for that list, and it hears of its own work as before', async () => {
  const { world, host, giver, asked, hold, release } = await aGiverWhoseListIsHeld()
  vi.spyOn(host['assistant'], 'isIt').mockImplementation((one) => one === giver)
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    hold()
    await host.send(giver, 'How far is the helper?', world.window)
    await pollUntil(
      () => world.sent.some((one) => one.words.includes('How far is the helper?')),
      'the words to reach the provider',
    )
    expect(asked).toEqual([])
    expect(warned.mock.calls.filter((call) => String(call[0]).startsWith('turn block'))).toEqual([])
    const added = whatThisAppAdded(
      world.sent.find((one) => one.words.includes('How far is the helper?'))!.words,
    )
    expect(added).toContain('Your current work:')
    expect(added).not.toContain('may be missing')
    expect(added).not.toContain(TURN_BLOCK_WORDS.helpersHeading)
    expect(added).not.toContain(TURN_BLOCK_WORDS.nobody)
  } finally {
    release()
  }
})
