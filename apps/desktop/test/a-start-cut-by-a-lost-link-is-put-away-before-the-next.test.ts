import { createRemoteRuntime } from '@brobot2/runtime/remote'
import { afterEach, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'
import { RecordingSink } from './lib/host-fixture'
import { deferredRelease } from './helpers/test-timing'

type Stopped = Awaited<ReturnType<typeof stoppedWhileOutOfReach>>

/** What a test held back, let go before its server and app are taken down. */
const held: { release: () => void }[] = []
afterEach(() => {
  for (const one of held.splice(0)) one.release()
})
const holding = () => {
  const one = deferredRelease()
  held.push(one)
  return one
}

/**
 * The server starts the conversation's program again and `lose` takes the link away before it has
 * answered; `goOn` lets the server finish that start.
 */
async function aStartCut(f: Stopped, words: string, lose: (cut: Promise<unknown>) => unknown) {
  const starting = holding()
  const goOn = holding()
  f.made.nextLink()
  const resume = f.made.resume.getMockImplementation()!
  f.made.resume.mockImplementationOnce(async (ref, options) => {
    starting.release()
    await goOn.promise
    return resume(ref, options)
  })
  const cut = f.send(words).catch((error: unknown) => error)
  await starting.promise
  await lose(cut)
  await cut
  return goOn
}

/** A start cut on a link the server never noticed losing: its program runs there, unknown here. */
async function aProgramLeftByACutStart(f: Stopped): Promise<void> {
  const goOn = await aStartCut(f, 'Cut.', () => f.made.loseTheLinkUnnoticed())
  goOn.release()
  await vi.waitFor(() => expect(f.steps).toContain('program 2 runs'))
}

/** One program on the transcript at a time: the cut one ended before the next began. */
const ONE_AT_A_TIME = [
  'program 1 runs',
  'program 1 exits',
  'program 2 runs',
  'program 2 exits',
  'program 3 runs',
]

const threeRan = (f: Stopped) =>
  vi.waitFor(() => expect(f.steps).toContain('program 3 runs'), { timeout: 5_000 })

// The link is lost while the server is starting a conversation's program again. The app's start
// fails, but the server goes on and the program runs there, whether it noticed the loss or not.
// The next start puts that program away first: one program on the transcript at a time. On a link
// that goes silent, the app gives up on the start before it learns that the link is lost.
it.each([
  'which the server noticed',
  'which the server never noticed',
  'found lost only after the app gave up on the start',
] as const)(
  'a start cut by a lost link, %s, is put away before the next one',
  async (how) => {
    const givesUpFirst = how === 'found lost only after the app gave up on the start'
    const f = await stoppedWhileOutOfReach(false, givesUpFirst ? { resumeTimeoutMs: 3_000 } : {})
    try {
      const goOn = await aStartCut(f, 'Cut.', async (cut) => {
        if (how === 'which the server noticed') return f.made.close()
        if (givesUpFirst) {
          f.made.theLinkGoesSilent()
          await cut
        }
        f.made.loseTheLinkUnnoticed()
      })
      goOn.release()
      await vi.waitFor(() => expect(f.steps).toContain('program 2 runs'))

      f.made.nextLink()
      await f.send('Again.')
      await threeRan(f)
      expect(f.steps).toEqual(ONE_AT_A_TIME)
    } finally {
      await f.done()
    }
  },
  30_000,
)

// The app restarts between the cut start and the next one, so all it knows of that program is what
// its record of the conversation says.
it('a start cut by a lost link is put away before the next one after a restart', async () => {
  const f = await stoppedWhileOutOfReach()
  let app: ReturnType<typeof f.made.host> | undefined
  try {
    await aProgramLeftByACutStart(f)
    await f.app.recordOpenForQuit()
    await f.app.closeAll()

    f.made.nextLink()
    app = f.made.host(false, { closeDrainTimeoutMs: 200 })
    const sink = new RecordingSink('fictional-window-after-the-restart')
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: f.id, text: 'After.' })
    await threeRan(f)
    expect(f.steps).toEqual(ONE_AT_A_TIME)
  } finally {
    await app?.recordOpenForQuit()
    await app?.closeAll()
    await f.done()
  }
}, 30_000)

// The second start is cut while its program is still starting there: the next one is refused until
// that program is up and can be put away, whatever the first cut start left behind.
it('a start cut twice by a lost link is put away before the next one', async () => {
  const f = await stoppedWhileOutOfReach()
  try {
    const first = await aStartCut(f, 'First.', () => f.made.close())
    first.release()
    await vi.waitFor(() => expect(f.steps).toContain('program 2 exits'))
    const second = await aStartCut(f, 'Second.', () => f.made.loseTheLinkUnnoticed())

    f.made.nextLink()
    expect(await f.send('Too soon.')).toMatchObject({
      kept: { why: expect.stringMatching(/can't be reached/) },
    })
    expect(f.steps).not.toContain('program 3 runs')
    second.release()
    await threeRan(f)
    await f.send('Again.')
    await vi.waitFor(() => expect(f.steps).toContain('program 4 runs'), { timeout: 5_000 })
    expect(f.steps).toEqual([...ONE_AT_A_TIME, 'program 3 exits', 'program 4 runs'])
  } finally {
    await f.done()
  }
}, 30_000)

// The words of the cut start wait, so the app's own check of the server starts it for them while a
// person sends more. The check's answer comes late: it must not close, under the same key, the
// program the send has started meanwhile.
it('a check of its server and a send at the same time put it away and start it once', async () => {
  const f = await stoppedWhileOutOfReach()
  const reply = holding()
  try {
    await aProgramLeftByACutStart(f)
    f.made.nextLink()
    const asked = holding()
    let replies = 0
    f.made.holdReconnectReply(async () => {
      if ((replies += 1) > 1) return
      asked.release()
      await reply.promise
    })
    const check = f.app.recheckDisconnectedServers()
    await asked.promise
    const sent = f.send('Again.')
    await vi
      .waitFor(() => expect(f.steps).toContain('program 3 runs'), { timeout: 200 })
      .catch(() => {})
    reply.release()
    await Promise.all([check, sent])
    const said = () =>
      f
        .turns()
        .map(({ event }) => (event.type === 'user_turn' ? event.text : ''))
        .join('\n')
        .match(/Cut\.|Again\./g)
    await vi.waitFor(() => expect(said()).toEqual(['Cut.', 'Again.']))
    await f.app.recheckDisconnectedServers()
    expect(f.steps).toEqual(ONE_AT_A_TIME)
  } finally {
    await f.done()
  }
}, 30_000)

it('a send joins a cold background check beyond the background deadline', async () => {
  const f = await stoppedWhileOutOfReach()
  const asked = holding()
  const reply = holding()
  try {
    await aProgramLeftByACutStart(f)
    f.made.nextLink()
    let statusReads = 0
    f.made.holdStatusReply(async () => {
      if ((statusReads += 1) !== 1) return
      asked.release()
      await reply.promise
    })
    let backgroundDone = false
    const background = f.app.recheckDisconnectedServers().then(() => {
      backgroundDone = true
    })
    await asked.promise
    const sent = f.send('Again.')
    await vi.waitFor(() => expect(backgroundDone).toBe(true), { timeout: 2_000 })
    expect(statusReads).toBe(1)
    expect(f.steps).not.toContain('program 3 runs')
    reply.release()
    await background
    expect(await sent).toBeUndefined()
    await threeRan(f)
    expect(f.steps).toEqual(ONE_AT_A_TIME)
    await vi.waitFor(() =>
      expect(
        f.turns().filter(({ event }) => event.type === 'user_turn' && event.text === 'Again.'),
      ).toHaveLength(1),
    )
  } finally {
    reply.release()
    await f.done()
  }
}, 30_000)

// The app gave up on that check before its server said what still runs there, and the send has
// started the next program by the time it does.
it('a put-away given up on leaves the program started since alone', async () => {
  const f = await stoppedWhileOutOfReach()
  const reply = holding()
  try {
    await aProgramLeftByACutStart(f)
    const link = f.made.nextLink()
    await createRemoteRuntime('claude', link).checkStatus('an-unused-key')
    let replies = 0
    f.made.holdStatusReply(async () => {
      if ((replies += 1) === 1) await reply.promise
    })
    await f.app.recheckDisconnectedServers()
    expect(f.steps).not.toContain('program 2 exits')
    await f.send('Again.')
    await threeRan(f)
    reply.release()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(f.steps).toEqual(ONE_AT_A_TIME)
  } finally {
    await f.done()
  }
}, 30_000)
