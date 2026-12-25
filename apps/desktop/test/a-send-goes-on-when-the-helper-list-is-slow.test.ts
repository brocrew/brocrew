import { afterEach, expect, it, vi } from 'vitest'
import { aServiceWorld } from './helpers/a-service-world'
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
  world.anAgent('fictional', 'normal')
  const reads = footerCandidateReads(world.store, world.db)
  const asked: string[] = []
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const host = world.aHost({
    ...reads,
    windowReader: {
      async read(query, signal) {
        if (query.kind === 'turn-block-candidates') {
          asked.push(query.sessionId)
          await held
        }
        return reads.windowReader!.read(query, signal)
      },
      close: () => reads.windowReader!.close(),
    },
  })
  const { sessionId: conversation } = await host.createSession(
    { provider: 'claude', profileId: 'fictional', cwd: world.folder, approvalMode: 'auto' },
    world.window,
  )
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  let answered = false
  try {
    const sending = host.send(conversation, 'Go on without the list', world.window).then(() => {
      answered = true
    })
    await pollUntil(() => asked.length > 0, 'the helper list to be asked for')
    // The read is held back and stays so: the Send is answered by the limit, not by the read.
    await pollUntil(() => answered, 'the Send to go on', { timeoutMs: 6_000 })
    const askedAtTheLimit = asked.length
    await sending
    await pollUntil(
      () => world.sent.some((one) => one.words.includes('Go on without the list')),
      'the words to reach the provider',
    )
    const words = world.sent.find((one) => one.words.includes('Go on without the list'))!.words
    process.stderr.write('SENT-BEGIN\n' + words + '\nSENT-END\n')
    // The agent is told less, and nothing false: the helpers give way to the pointer, and it is not
    // told that nobody waits on it.
    expect(whatThisAppAdded(words)).toContain('list_tasks shows the work you gave.')
    expect(words).not.toContain(TURN_BLOCK_WORDS.helpersHeading)
    expect(words).not.toContain(TURN_BLOCK_WORDS.nobody)
    release()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(asked).toHaveLength(askedAtTheLimit)
    expect(
      warned.mock.calls.filter((call) =>
        String(call[0]).startsWith(`turn block limit passed for ${conversation} after `),
      ),
    ).not.toHaveLength(0)
  } finally {
    release()
  }
})
