import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeEvent } from '../src/events'
import {
  createRemoteRuntime,
  happenedAt,
  isToldAgain,
  numberInRow,
  rowOfEvent,
  type RemoteRuntime,
  wasStored,
} from '../src/remote/runtime'
import type { SessionHandle } from '../src/runtime'
import { turnOperations } from '../src/remote/server'
import { FakeRuntime } from './fake-runtime'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
  vi.useRealTimers()
})

const aTick = () => new Promise<void>((resolve) => setImmediate(resolve))
const said = (text: string): RuntimeEvent => ({ type: 'assistant_message', text, messageId: text })

/** A host from before events had numbers, which knows nothing of how far an app got. */
function anOlderHost(link: RemoteLink): void {
  const ask = link.ask.bind(link)
  vi.spyOn(link, 'ask').mockImplementation((op, args, signal) =>
    ask(op, { ...(args as object), n: undefined, clock: undefined }, signal),
  )
  const handle = link.handle.bind(link)
  vi.spyOn(link, 'handle').mockImplementation((op, run) =>
    handle(op, (args, from) => run({ ...(args as object), received: undefined }, from)),
  )
}

/** The app puts what it is told into its record, as it comes; "unwritten" could not be. */
function keeps(session: SessionHandle, told: RuntimeEvent[] = []): void {
  void (async () => {
    for await (const event of session.events()) {
      told.push(event)
      if (words([event])![0] !== 'unwritten') wasStored(event)
    }
  })().catch(() => {})
}

/** The app puts all it was handed into its record, but for `lacking`, and says how far it got. */
function takesAll(
  { events, session }: Awaited<ReturnType<RemoteRuntime['reconnect']>>,
  lacking?: string,
): void {
  for (const event of events!) if (words([event])![0] !== lacking) wasStored(event)
  session!.tookWhatWasHandedOver()
}

async function running(older = false, onTheAppsMachine = false) {
  const fake = new FakeRuntime('codex')
  const start = vi.spyOn(fake, 'start')
  const turns = turnOperations({ runtimeFor: () => fake, onTheAppsMachine })
  const peer = () => {
    const [fromApp, toServer, toApp] = [new PassThrough(), new PassThrough(), new PassThrough()]
    const fromServer = new PassThrough()
    fromApp.pipe(toServer)
    fromServer.pipe(toApp)
    const app = new RemoteLink(toApp, fromApp)
    const server = new RemoteLink(toServer, fromServer)
    let beforeHandingOver = async () => {}
    if (older) anOlderHost(server)
    else {
      const handle = server.handle.bind(server)
      vi.spyOn(server, 'handle').mockImplementation((op, run) =>
        op !== 'turn.reconnect'
          ? handle(op, run)
          : handle(op, async (args, from) => {
              const answer = await run(args, from)
              await beforeHandingOver()
              return answer
            }),
      )
    }
    turns.bind(server)
    closing.push(() => {
      app.close()
      server.close()
    })
    return {
      app,
      runtime: createRemoteRuntime('codex', app, { onTheAppsMachine }),
      /** What happens there once it is decided what is handed over, and before that leaves. */
      meanwhile: (happens: () => Promise<void>) => {
        beforeHandingOver = happens
      },
      /** What the app writes no longer arrives, its word that it took an event included. */
      muteTheApp: () => void fromApp.unpipe(toServer),
      /** What the app writes is on its way until the returned call lets it arrive. */
      holdAsks: () => {
        fromApp.unpipe(toServer)
        return () => void fromApp.pipe(toServer)
      },
      /** What the server says is on its way until the returned call lets it arrive. */
      holdAnswers: () => {
        fromServer.unpipe(toApp)
        return () => void fromServer.pipe(toApp)
      },
      /** Nothing arrives any more on either side, and neither notices. */
      cut: () => {
        fromApp.unpipe(toServer)
        fromServer.unpipe(toApp)
      },
    }
  }
  const first = peer()
  const open = async (replaces?: SessionHandle) => {
    const session = await first.runtime.start({
      cwd: '/fictional-work',
      providerHome: '/fictional-home',
      approvalMode: 'auto',
      ...(replaces && { replaces }),
    })
    const told: RuntimeEvent[] = []
    keeps(session, told)
    const handle = await start.mock.results.at(-1)!.value
    handle.holdNextTurn()
    await session.send('Work.')
    await aTick()
    const tell = async (event: RuntimeEvent) => {
      handle['push'](event)
      await aTick()
    }
    const push = (text: string) => tell(said(text))
    closing.push(() => void handle.close())
    /** When each of the words told so far happened, in minutes since `from`. */
    const minutesOf = (from: number, events: readonly RuntimeEvent[] = told) =>
      events.flatMap((event) => {
        const at = happenedAt(event)
        return words([event])!.map((text) => [text, at === undefined ? at : (at - from) / 60_000])
      })
    return { session, push, tell, minutesOf }
  }
  return { first, peer, open, ...(await open()) }
}

const words = (events: readonly RuntimeEvent[] | undefined) =>
  events?.flatMap((event) => (event.type === 'assistant_message' ? [event.text] : []))

it('tells again what was lost with the link, in order, and nothing the app took', async () => {
  const f = await running()
  await f.push('taken')
  f.first.cut()
  await f.push('lost one')
  await f.push('lost two')
  const again = await f
    .peer()
    .runtime.reconnect(
      f.session.serverSessionKey,
      undefined,
      '/fictional-work',
      undefined,
      f.session,
    )
  expect(words(again.events)).toEqual(['lost one', 'lost two'])
  takesAll(again)
  await aTick()
  const later = await f
    .peer()
    .runtime.reconnect(
      f.session.serverSessionKey,
      undefined,
      '/fictional-work',
      undefined,
      again.session,
    )
  expect(words(later.events)).toEqual([])
})

it('does not repeat what the app took when only its word of that was lost', async () => {
  const f = await running()
  f.first.muteTheApp()
  await f.push('taken without a word')
  f.first.cut()
  await f.push('lost')
  const again = await f
    .peer()
    .runtime.reconnect(
      f.session.serverSessionKey,
      undefined,
      '/fictional-work',
      undefined,
      f.session,
    )
  expect(words(again.events)).toEqual(['lost'])
})

it('gives an older app what it was given before: what came while there was no link', async () => {
  const f = await running()
  f.first.cut()
  await f.push('lost')
  f.first.app.close()
  const next = f.peer()
  const again = await next.app.ask<{ events: RuntimeEvent[] }>('turn.reconnect', {
    key: f.session.serverSessionKey,
    keepsRequests: true,
  })
  expect(words(again.events)).toEqual([])
})

it.each([
  ['the link is lost without a word', []],
  ['its host heard that the link ended', ['away']],
] as const)('gets from an older host what it got before when %s', async (how, expected) => {
  const f = await running(true)
  await f.push('taken')
  if (how === 'the link is lost without a word') f.first.cut()
  else {
    f.first.app.close()
    await aTick()
  }
  await f.push('away')
  const again = await f
    .peer()
    .runtime.reconnect(
      f.session.serverSessionKey,
      undefined,
      '/fictional-work',
      undefined,
      f.session,
    )
  expect(words(again.events)).toEqual(expected)
})

it('keeps nothing of what a connected app took, and hands over once what came while it was closed', async () => {
  const f = await running()
  for (let i = 0; i < 50; i += 1) await f.push(`taken ${i}`)
  f.first.app.close()
  await aTick()
  await f.push('while closed')
  const meet = () =>
    f.peer().runtime.reconnect(f.session.serverSessionKey, undefined, '/fictional-work')
  const first = await meet()
  expect(words(first.events)).toEqual(['while closed'])
  takesAll(first)
  await aTick()
  expect(words((await meet()).events)).toEqual([])
})

it("says when each happened by this computer's clock, however wrong the server's is", async () => {
  const evening = Date.parse('2027-01-10T22:00:00Z')
  const minutes = (count: number) => count * 60_000
  vi.useFakeTimers({ toFake: ['Date', 'performance'], now: evening })
  const f = await running()
  f.first.app.close()
  await aTick()
  vi.advanceTimersByTime(minutes(30))
  await f.push('one')
  // The server's clock is set, hours ahead and then back again.
  vi.setSystemTime(evening + minutes(300))
  vi.advanceTimersByTime(minutes(10))
  await f.push('two')
  vi.setSystemTime(evening + minutes(40))
  vi.advanceTimersByTime(minutes(480))
  const { events } = await f
    .peer()
    .runtime.reconnect(f.session.serverSessionKey, undefined, '/fictional-work')
  expect(words(events)).toEqual(['one', 'two'])
  expect(events?.map((event) => happenedAt(event))).toEqual([
    evening + minutes(30),
    evening + minutes(40),
  ])
})

it('says when each happened however long the answer is on its way', async () => {
  const evening = Date.parse('2027-01-10T22:00:00Z')
  vi.useFakeTimers({ toFake: ['Date', 'performance'], now: evening })
  const f = await running()
  f.first.app.close()
  await aTick()
  vi.advanceTimersByTime(60_000)
  await f.push('while closed')
  vi.advanceTimersByTime(60_000)
  const next = f.peer()
  const arrives = next.holdAnswers()
  const again = next.runtime.reconnect(f.session.serverSessionKey, undefined, '/fictional-work')
  await aTick()
  vi.advanceTimersByTime(120_000)
  arrives()
  const { events } = await again
  expect(events?.map((event) => happenedAt(event))).toEqual([evening + 60_000])
})

describe('held up on a link that froze and did not break', () => {
  const evening = Date.parse('2027-01-10T22:00:00Z')
  const minutes = (count: number) => vi.advanceTimersByTime(count * 60_000)
  const atNight = () => vi.useFakeTimers({ toFake: ['Date', 'performance'], now: evening })

  it('says when each happened, not when it arrived', async () => {
    atNight()
    const f = await running()
    await f.push('awake')
    const wakes = f.first.holdAnswers()
    minutes(30)
    await f.push('one')
    minutes(60)
    await f.push('two')
    minutes(5)
    wakes()
    await aTick()
    await f.push('awake again')
    expect(f.minutesOf(evening)).toEqual([
      ['awake', 0],
      ['one', 30],
      ['two', 90],
      ['awake again', 95],
    ])
  })

  it('says it after a sleep of the server too, in which its running clock stood still', async () => {
    atNight()
    const f = await running()
    await f.push('one')
    vi.setSystemTime(evening + 60 * 60_000)
    await f.push('two')
    expect(f.minutesOf(evening)).toEqual([
      ['one', 0],
      ['two', 60],
    ])
  })

  /** The app was closed, and meets it again on a new link. */
  const metAgain = async (freezes: 'after the meeting' | 'in the meeting') => {
    atNight()
    const f = await running()
    f.first.app.close()
    await aTick()
    const next = f.peer()
    let wakes = freezes === 'in the meeting' ? next.holdAnswers() : undefined
    const met = next.runtime.reconnect(f.session.serverSessionKey, undefined, '/fictional-work')
    if (freezes === 'after the meeting') {
      await met
      wakes = next.holdAnswers()
    } else await aTick()
    const told: RuntimeEvent[] = []
    void met.then(({ session }) => keeps(session!, told))
    return { push: f.push, wakes: wakes!, minutesOf: () => f.minutesOf(evening, told) }
  }

  it('says it as well when nothing was told between the meeting and the sleep', async () => {
    const f = await metAgain('after the meeting')
    minutes(20)
    await f.push('one')
    minutes(60)
    f.wakes()
    await aTick()
    expect(f.minutesOf()).toEqual([['one', 20]])
  })

  it('never says one happened after it arrived, nor before an earlier one', async () => {
    const f = await metAgain('in the meeting')
    minutes(50)
    await f.push('one')
    minutes(5)
    await f.push('two')
    minutes(5)
    f.wakes()
    await aTick()
    // Nothing came quickly, so the least late is the measure.
    await f.push('three')
    expect(f.minutesOf()).toEqual([
      ['one', 60],
      ['two', 60],
      ['three', 60],
    ])
  })

  describe('while an open conversation meets its server again', () => {
    /** Its link was lost in the evening, half an hour passes, and it is met again on a new one. */
    const metAgainOpen = async (held: 'answer' | 'question') => {
      atNight()
      const f = await running()
      await f.push('awake')
      f.first.cut()
      minutes(30)
      await f.push('missed')
      minutes(10)
      const next = f.peer()
      const wakes = held === 'answer' ? next.holdAnswers() : next.holdAsks()
      const { serverSessionKey } = f.session
      const cwd = '/fictional-work'
      const met = next.runtime.reconnect(serverSessionKey, undefined, cwd, undefined, f.session)
      const told: RuntimeEvent[] = []
      void met.then(({ events, session }) => {
        told.push(...events!)
        keeps(session!, told)
      })
      await aTick()
      return { ...f, wakes, minutesOf: () => f.minutesOf(evening, told) }
    }

    it.each(['answer', 'question'] as const)(
      'says when each happened, though the %s was held up for an hour',
      async (held) => {
        const f = await metAgainOpen(held)
        minutes(20)
        await f.push('one')
        minutes(40)
        f.wakes()
        await aTick()
        await f.push('two')
        expect(f.minutesOf()).toEqual([
          ['missed', 30],
          ['one', 60],
          ['two', 100],
        ])
      },
    )
  })

  it.each([
    ['hours ahead of what it is now', 300],
    ['hours behind what it is now', -300],
  ] as const)('goes by the new link where the server’s clock was %s', async (_which, was) => {
    atNight()
    const f = await running()
    const arrives = f.first.holdAnswers()
    vi.setSystemTime(evening + was * 60_000)
    await f.push('with the clock wrong')
    vi.setSystemTime(evening)
    arrives()
    await aTick()
    f.first.cut()
    minutes(30)
    await f.push('missed')
    minutes(10)
    const { serverSessionKey } = f.session
    const { events, session } = await f
      .peer()
      .runtime.reconnect(serverSessionKey, undefined, '/fictional-work', undefined, f.session)
    const told = [...events!]
    keeps(session!, told)
    minutes(5)
    await f.push('one')
    expect(f.minutesOf(evening, told)).toEqual([
      ['missed', 30],
      ['one', 45],
    ])
  })

  it.each([
    ['an older host, which does not say it', true, false],
    ["a host on the app's machine", false, true],
  ] as const)('leaves the time to the app for %s', async (_which, older, here) => {
    atNight()
    const f = await running(older, here)
    await f.push('one')
    expect(f.minutesOf(evening)).toEqual([['one', undefined]])
  })
})

it.each([
  ['says nothing of the time when an older host does not', undefined, undefined],
  ['says it in whole milliseconds', [600.4], -600],
] as const)('%s', async (_what, ago, before) => {
  const now = Date.parse('2027-01-10T22:00:00Z')
  vi.useFakeTimers({ toFake: ['Date', 'performance'], now })
  const f = await running()
  f.first.app.close()
  await aTick()
  await f.push('while closed')
  const next = f.peer()
  const ask = next.app.ask.bind(next.app)
  vi.spyOn(next.app, 'ask').mockImplementation(async (op, args, signal) => ({
    ...(await ask<object>(op, args, signal)),
    ago,
  }))
  const { events } = await next.runtime.reconnect(
    f.session.serverSessionKey,
    undefined,
    '/fictional-work',
  )
  expect(words(events)).toEqual(['while closed'])
  expect(events?.map((event) => happenedAt(event))).toEqual([
    before === undefined ? undefined : now + before,
  ])
})

describe('nothing is lost while it is handed over', () => {
  /** An app that was closed meets the host on a new link; `received` is what its record holds. */
  const meet = (
    f: Awaited<ReturnType<typeof running>>,
    peer = f.peer(),
    received?: number,
    previous?: SessionHandle,
  ) =>
    peer.runtime.reconnect(
      f.session.serverSessionKey,
      undefined,
      '/fictional-work',
      undefined,
      previous,
      received,
    )
  const closedAt = async (...said: string[]) => {
    const f = await running()
    f.first.app.close()
    await aTick()
    for (const one of said) await f.push(one)
    return f
  }

  it('tells again what it handed over when that answer is lost, however often', async () => {
    const f = await closedAt('one')
    for (const later of ['two', 'three', 'four']) {
      const peer = f.peer()
      peer.holdAnswers()
      meet(f, peer).catch(() => {})
      await aTick()
      peer.app.close()
      await aTick()
      await f.push(later)
    }
    const { events } = await meet(f)
    expect(words(events)).toEqual(['one', 'two', 'three', 'four'])
  })

  it('tells again what an app got and did not say it took, and only what its record lacks', async () => {
    const f = await closedAt('one', 'two', 'three')
    const all = await meet(f)
    expect(words(all.events)).toEqual(['one', 'two', 'three'])
    expect(words((await meet(f)).events)).toEqual(['one', 'two', 'three'])
    const numbers = all.events!.map((event) => numberInRow(rowOfEvent(event)!))
    expect(words((await meet(f, undefined, numbers[1])).events)).toEqual(['three'])
    // Said to be in the record, so it is not kept there any more.
    expect(words((await meet(f)).events)).toEqual(['three'])
  })

  it('tells again what came on a new link before the app had stored it', async () => {
    const f = await closedAt('one')
    takesAll(await meet(f))
    await f.push('two')
    // Closed now: "two" arrived, and nobody put it into the record.
    f.first.app.close()
    expect(words((await meet(f)).events)).toEqual(['two'])
  })

  it('knows the number of what was handed over at the next lost link', async () => {
    const f = await closedAt('one')
    const peer = f.peer()
    const met = await meet(f, peer)
    peer.muteTheApp()
    takesAll(met)
    await aTick()
    expect(words((await meet(f, undefined, undefined, met.session)).events)).toEqual([])
  })

  describe('the words a message was streamed in', () => {
    const word = (text: string): RuntimeEvent => ({ type: 'assistant_delta', text })
    const child = { ...said('a child says'), parentToolCallId: 'call' } as RuntimeEvent
    const turn: RuntimeEvent = { type: 'turn', state: 'interrupted' }
    const all = (events: readonly RuntimeEvent[] | undefined) =>
      events?.map((event) => ('text' in event ? event.text : event.type))

    it.each([
      ['go once it is there', [word('a'), word('b'), said('ab')], ['ab']],
      ['stay while it is on its way', [said('ab'), word('c'), word('d')], ['ab', 'c', 'd']],
      ['stay when it never came', [word('a'), turn, said('later')], ['a', 'turn', 'later']],
      ['stay when only a child spoke', [word('a'), child], ['a', 'a child says']],
      [
        'go with a child in between',
        [word('a'), child, said('a whole')],
        ['a child says', 'a whole'],
      ],
    ] as const)('%s', async (_what, events, expected) => {
      const f = await closedAt()
      for (const event of events) await f.tell(event)
      expect(all((await meet(f)).events)).toEqual(expected)
    })

    it('are followed by it when the link is lost in the middle', async () => {
      const f = await running()
      await f.tell(word('a'))
      f.first.cut()
      await f.tell(word('b'))
      await f.push('ab')
      const { events } = await meet(f, undefined, undefined, f.session)
      expect(all(events)).toEqual(['ab'])
    })
  })

  it('keeps what the app could not write, and all after it', async () => {
    const f = await closedAt('one', 'two', 'three')
    takesAll(await meet(f), 'two')
    await aTick()
    expect(words((await meet(f)).events)).toEqual(['two', 'three'])
  })

  it('tells again what came live and could not be written, though the next one was', async () => {
    const f = await running()
    for (const one of ['before', 'unwritten', 'after']) await f.push(one)
    f.first.app.close()
    await aTick()
    await f.push('while closed')
    const { events } = await meet(f, undefined, undefined, f.session)
    expect(words(events)).toEqual(['unwritten', 'while closed'])
  })

  it('keeps what the app could not write when a later one came before what was handed over', async () => {
    const f = await closedAt('one', 'two')
    const peer = f.peer()
    peer.meanwhile(() => f.push('three'))
    const met = await meet(f, peer)
    expect(words(met.events)).toEqual(['one', 'two'])
    takesAll(met, 'two')
    await aTick()
    expect(words((await meet(f)).events)).toEqual(['two', 'three'])
  })

  it('tells again on the same link what the app refused, and all that came after it', async () => {
    const f = await closedAt()
    const peer = f.peer()
    const { session } = await meet(f, peer)
    const events = session!.events()[Symbol.asyncIterator]()
    await f.push('one')
    await f.push('two')
    wasStored((await events.next()).value as RuntimeEvent)
    expect(isToldAgain((await events.next()).value as RuntimeEvent)).toBe(true)
    await f.push('three')
    await expect(events.next()).rejects.toThrow()
    const again = await meet(f, peer, undefined, session)
    expect(words(again.events)).toEqual(['two', 'three'])
  })

  it('does not take the numbers of an earlier start for those of the one in its place', async () => {
    const f = await running()
    for (let i = 0; i < 12; i += 1) await f.push(`${i}`)
    await f.session.close()
    const next = await f.open(f.session)
    expect(next.session.serverSessionKey).toBe(f.session.serverSessionKey)
    f.first.app.close()
    await aTick()
    await next.push('later')
    const { events } = await meet(f)
    expect(words(events)).toEqual(['later'])
  })

  it('gives an app that does not confirm what it always gave: once', async () => {
    const f = await closedAt('one')
    const ask = () =>
      f.peer().app.ask<{ events: RuntimeEvent[] }>('turn.reconnect', {
        key: f.session.serverSessionKey,
        keepsRequests: true,
        received: 0,
      })
    expect(words((await ask()).events)).toEqual(['one'])
    expect(words((await ask()).events)).toEqual([])
  })
})
