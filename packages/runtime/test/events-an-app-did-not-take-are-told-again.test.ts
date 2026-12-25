import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeEvent } from '../src/events'
import { createRemoteRuntime, happenedAt } from '../src/remote/runtime'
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
    ask(op, { ...(args as object), n: undefined }, signal),
  )
  const handle = link.handle.bind(link)
  vi.spyOn(link, 'handle').mockImplementation((op, run) =>
    handle(op, (args, from) => run({ ...(args as object), received: undefined }, from)),
  )
}

async function running(older = false) {
  const fake = new FakeRuntime('codex')
  const start = vi.spyOn(fake, 'start')
  const turns = turnOperations({ runtimeFor: () => fake })
  const peer = () => {
    const [fromApp, toServer, toApp] = [new PassThrough(), new PassThrough(), new PassThrough()]
    const fromServer = new PassThrough()
    fromApp.pipe(toServer)
    fromServer.pipe(toApp)
    const app = new RemoteLink(toApp, fromApp)
    const server = new RemoteLink(toServer, fromServer)
    if (older) anOlderHost(server)
    turns.bind(server)
    closing.push(() => {
      app.close()
      server.close()
    })
    return {
      app,
      runtime: createRemoteRuntime('codex', app),
      /** What the app writes no longer arrives, its word that it took an event included. */
      muteTheApp: () => void fromApp.unpipe(toServer),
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
  const session = await first.runtime.start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
    approvalMode: 'auto',
  })
  const handle = await start.mock.results[0]!.value
  handle.holdNextTurn()
  await session.send('Work.')
  await aTick()
  const push = async (text: string) => {
    handle['push'](said(text))
    await aTick()
  }
  closing.push(() => void handle.close())
  return { first, peer, session, push }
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
  expect(words((await meet()).events)).toEqual(['while closed'])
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
