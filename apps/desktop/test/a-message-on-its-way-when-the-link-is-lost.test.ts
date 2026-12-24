import type { AgentToolAnswer } from '@brobot2/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/**
 * A message leaves for a server and the link is lost before its answer. The server is asked which
 * message it took last, so what arrived counts once and what did not is not lost.
 */

const WORDS = 'Water the fictional plants.'
const HELD = "BroCrew holds it and will settle it when the server is back. Don't send it again."

type Sender = 'a person' | 'an agent'
type Provider = 'codex' | 'claude'

async function onItsWay(
  provider: Provider,
  run: (on: Awaited<ReturnType<typeof open>>) => Promise<void>,
) {
  const on = await open(provider)
  try {
    await run(on)
  } finally {
    await on.shut()
  }
}

async function open(provider: Provider) {
  const f = fixture('normal', [], undefined, provider)
  const app = f.host()
  const sink = new RecordingSink('fictional-window')
  const asker = await create(app, sink, f.connection.id, undefined, provider)
  const there = await create(app, sink, f.connection.id, undefined, provider)
  const handle = await f.start.mock.results[1]!.value
  // What the provider itself is handed, whichever program of it runs by then.
  const proto = Object.getPrototypeOf(handle) as { send: (...args: unknown[]) => Promise<void> }
  const taken = vi.spyOn(proto, 'send')
  const events = () => f.world.store.events(there).map(({ event }) => event)
  return {
    f,
    sink,
    there,
    events,
    /** How often the provider was given these words. */
    given: (words = WORDS) =>
      taken.mock.calls.filter(([text]) => String(text).includes(words)).length,
    turns: (words = WORDS) =>
      events().filter((event) => event.type === 'user_turn' && event.text.includes(words)),
    /** Holds the next message at the provider's door, so the link can go while it is on its way. */
    atTheDoor() {
      const [arrived, mayGoOn] = [deferredRelease(), deferredRelease()]
      const send = proto.send
      vi.spyOn(proto, 'send').mockImplementationOnce(async function (this: unknown, ...args) {
        arrived.release()
        await mayGoOn.promise
        return send.apply(this, args)
      })
      return { arrived: arrived.promise, goOn: () => mayGoOn.release() }
    },
    send: (by: Sender, words = WORDS): Promise<unknown> =>
      by === 'a person'
        ? executeRuntimeCommand(app, sink, { kind: 'send', sessionId: there, text: words })
        : agentToolsFor(app, asker)
            .tools.find((one) => one.name === 'message_agent')!
            .call({ agent: there, text: words }),
    meetAgain: () => app.checkServerStatus(there, sink),
    stop: () => executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId: there }),
    async shut() {
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

const everyone = (['codex', 'claude'] as const).flatMap((provider) =>
  (['a person', 'an agent'] as const).map((by) => [provider, by] as const),
)

describe('a message on its way to a server', () => {
  it.each(everyone)('that arrived counts once: %s, from %s', (provider, by) =>
    onItsWay(provider, async (on) => {
      const door = on.atTheDoor()
      const sending = on.send(by)
      await door.arrived
      on.f.loseTheLinkUnnoticed()
      door.goOn()
      const said = await sending
      if (by === 'an agent') expect((said as AgentToolAnswer).text).toContain(HELD)
      expect(on.turns()).toEqual([])
      expect(on.events()).toContainEqual(
        expect.objectContaining({ type: 'message_queued', sendInProgress: true, text: WORDS }),
      )

      on.f.nextLink()
      await on.meetAgain()
      await vi.waitFor(() =>
        expect(on.events().some((event) => event.type === 'assistant_message')).toBe(true),
      )
      expect(on.given()).toBe(1)
      expect(on.turns()).toHaveLength(1)
      const kinds = on.events().map(({ type }) => type)
      expect(kinds.indexOf('user_turn')).toBeLessThan(kinds.indexOf('assistant_message'))
      expect(on.events()).toContainEqual(
        expect.objectContaining({ type: 'message_unqueued', reason: 'sent', text: WORDS }),
      )
    }),
  )

  it.each(everyone)('that never arrived is not lost: %s, from %s', (provider, by) =>
    onItsWay(provider, async (on) => {
      const dropped = deferredRelease()
      on.f.dropNextInput(() => dropped.release())
      const sending = on.send(by)
      await dropped.promise
      on.f.close()
      await sending
      expect(on.given()).toBe(0)

      on.f.nextLink()
      await on.meetAgain()
      if (by === 'a person') {
        // Offered back to who wrote it, and sent by nobody.
        await vi.waitFor(() =>
          expect(on.events()).toContainEqual(
            expect.objectContaining({
              type: 'message_unqueued',
              reason: 'abandoned',
              detail: 'the link to the server was lost first',
              text: WORDS,
            }),
          ),
        )
        expect(on.given()).toBe(0)
        expect(on.turns()).toEqual([])
      } else {
        await vi.waitFor(() => expect(on.turns()).toHaveLength(1), { timeout: 5_000 })
        expect(on.given()).toBe(1)
      }
    }),
  )

  it('holds back a second one while the first is on its way, and each goes once', () =>
    onItsWay('codex', async (on) => {
      const door = on.atTheDoor()
      const first = on.send('a person')
      await door.arrived
      const second = on.send('an agent', 'Then feed the fictional fish.')
      await second
      expect(on.given('Then feed the fictional fish.')).toBe(0)
      on.f.loseTheLinkUnnoticed()
      door.goOn()
      await first
      on.f.nextLink()
      await on.meetAgain()
      await vi.waitFor(() => expect(on.turns('Then feed the fictional fish.')).toHaveLength(1), {
        timeout: 5_000,
      })
      expect([on.given(), on.given('Then feed the fictional fish.')]).toEqual([1, 1])
      expect(on.turns()).toHaveLength(1)
    }))

  it('no longer holds the second one back once Stop was pressed, though the first is never answered', () =>
    onItsWay('codex', async (on) => {
      const door = on.atTheDoor()
      void on.send('a person')
      await door.arrived
      await on.send('an agent', 'Then feed the fictional fish.')
      await on.stop()
      await on.send('an agent', 'And the fictional cat.')
      await vi.waitFor(() => expect(on.given('And the fictional cat.')).toBeGreaterThan(0), {
        timeout: 5_000,
      })
      expect(on.given()).toBe(1)
      door.goOn()
    }))

  it('says a message may have arrived when Stop had let another go after it', () =>
    onItsWay('codex', async (on) => {
      const door = on.atTheDoor()
      const sending = on.send('an agent')
      await door.arrived
      await on.stop()
      on.f.loseTheLinkUnnoticed()
      expect(((await sending) as AgentToolAnswer).structured).toMatchObject({
        outcome: 'refused',
        rail: 'that-server-may-have-it',
      })
      door.goOn()
    }))

  it('is left as unconfirmed when its server has started again and can no longer say', () =>
    onItsWay('codex', async (on) => {
      const door = on.atTheDoor()
      const sending = on.send('a person')
      await door.arrived
      on.f.loseTheLinkUnnoticed()
      door.goOn()
      await sending
      on.f.nextLink(true)
      await on.meetAgain()
      expect(on.events()).toContainEqual(
        expect.objectContaining({ type: 'message_unqueued', reason: 'handover', text: WORDS }),
      )
      expect(on.turns()).toEqual([])
    }))
})

describe('an older server, which keeps no number', () => {
  const anOlderServer = () => {
    const parse = JSON.parse
    vi.spyOn(JSON, 'parse').mockImplementation((text: string, reviver) => {
      const read: unknown = parse(text, reviver)
      const value = (read as { value?: Record<string, unknown> } | null)?.value
      const state = (value?.['state'] ?? (read as { args?: { state?: unknown } })?.args?.state) as
        Record<string, unknown> | undefined
      delete state?.['saysWhatItTook']
      if (value !== null && typeof value === 'object') delete value['took']
      return read
    })
  }

  it('leaves a person’s words in the box, and tells an agent to look first', () =>
    (async () => {
      anOlderServer()
      await onItsWay('codex', async (on) => {
        const door = on.atTheDoor()
        const sending = on.send('a person')
        await door.arrived
        on.f.loseTheLinkUnnoticed()
        await expect(sending).rejects.toThrow()
        door.goOn()
        expect(on.events().some(({ type }) => type === 'message_queued')).toBe(false)
      })
      await onItsWay('codex', async (on) => {
        const door = on.atTheDoor()
        const sending = on.send('an agent')
        await door.arrived
        on.f.loseTheLinkUnnoticed()
        const said = (await sending) as AgentToolAnswer
        door.goOn()
        expect(said.structured).toMatchObject({
          outcome: 'refused',
          rail: 'that-server-may-have-it',
        })
        expect(said.text).toContain(
          'it may have arrived. Look at the conversation before you send it again.',
        )
      })
    })())
})
