import { expect, it, vi } from 'vitest'
import type { FakeRuntime } from '@brobot2/runtime/testing'
import { addProviderConnection } from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import type { RuntimeEventSink } from '../src/main/runtime/runtime-host'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import {
  db,
  dir,
  fixture,
  host,
  saved,
  sink,
  useConnectionWorld,
} from './helpers/connection-host-world'

useConnectionWorld()

it('a key change reaches only the running conversations on that key’s connection', async () => {
  const keys = await ApiKeys.open(dir)
  const f = fixture(keys)
  saved.add('claude')
  /** Every launch prepared on a connection, with the key it read. Model reads prepare one too. */
  const prepared: { id: string; key: string | null; runtime: FakeRuntime }[] = []
  f.prepared.mockImplementation(async (provider, profile, connection) => {
    const runtime = f.create(provider)
    if (connection !== undefined)
      prepared.push({
        id: connection.id,
        key: await keys.read(provider, connection.id),
        runtime,
      })
    return { home: await f.prepare(provider, profile), runtime }
  })
  /** The keys a connection's conversation was started or resumed on. */
  const ranOn = (id: string): (string | null)[] =>
    prepared
      .filter(
        ({ runtime, ...one }) =>
          one.id === id &&
          vi.mocked(runtime.start).mock.calls.length + vi.mocked(runtime.resume).mock.calls.length >
            0,
      )
      .map((one) => one.key)

  async function conversationOn(name: string, profileId: string) {
    const { id } = addProviderConnection(db, { provider: 'claude', name })
    await keys.set('claude', `fictional-${profileId}-key`, id)
    const events: string[] = []
    /** The conversation as its window draws it. */
    const drawn = createTranscript()
    const by: RuntimeEventSink = {
      ...sink,
      send(message) {
        const { event } = message
        applyEvent(drawn, event)
        events.push(event.type === 'turn' ? `turn ${event.state}` : event.type)
      },
    }
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, connectionId: id, approvalMode: 'auto' },
      by,
    )
    const times = (type: string): number => events.filter((one) => one === type).length
    /** One message, to the end of its turn. */
    async function send(words: string): Promise<void> {
      const done = times('turn completed')
      await host.send(sessionId, words, by)
      await vi.waitFor(() => expect(times('turn completed')).toBeGreaterThan(done))
    }
    await send('carry on')
    const notices = () => drawn.items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
    return { id, send, reopens: () => times('reopened'), notices }
  }

  const moss = await conversationOn('Moss', 'moss')
  const willow = await conversationOn('Willow', 'willow')
  await host.setApiKey('claude', 'fictional-willow-key-two', willow.id)
  await moss.send('after Willow’s key changed')
  expect(moss.reopens()).toBe(0)
  expect(ranOn(moss.id)).toEqual(['fictional-moss-key'])
  await willow.send('after my key changed')
  expect(willow.reopens()).toBe(1)
  // A key was replaced, so the reopened conversation's line says nothing of a sign-in.
  expect(willow.notices()).toContain('Reopened. “Allow for this conversation” approvals reset.')
  expect(willow.notices().filter((said) => /sign-in/i.test(said))).toEqual([])
  expect(ranOn(willow.id)).toEqual(['fictional-willow-key', 'fictional-willow-key-two'])

  // Neither runs on the built-in key.
  await host.setApiKey('claude', 'fictional-built-in-key')
  await moss.send('after the built-in key changed')
  await willow.send('after the built-in key changed')
  expect([moss.reopens(), willow.reopens()]).toEqual([0, 1])

  await host.removeApiKey('claude', willow.id)
  await moss.send('after Willow’s key was removed')
  expect([moss.reopens(), ranOn(moss.id)]).toEqual([0, ['fictional-moss-key']])
})

it.each(['direct', 'queued'] as const)(
  'rechecks the same connection key after %s footer preparation',
  async (route) => {
    const keys = await ApiKeys.open(dir)
    fixture(keys)
    saved.add('claude')
    const { id } = addProviderConnection(db, { provider: 'claude', name: 'Fictional connection' })
    await keys.set('claude', 'fictional-key-before', id)
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId: 'worker', connectionId: id, approvalMode: 'auto' },
      sink,
    )
    const old = host['slots'].get(sessionId)!.session!
    const oldSend = vi.spyOn(old.handle, 'send')
    let release!: () => void
    let entered!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const prepare = host['prepareTurnBlock'].bind(host)
    let first = true
    host['prepareTurnBlock'] = async (...args) => {
      const answer = await prepare(...args)
      if (args[0].id === sessionId && first) {
        first = false
        entered()
        await held
      }
      return answer
    }
    const words = 'The input after a fictional key replacement'
    if (route === 'queued') {
      await host.pause('pause', sink)
      expect((await host.queueMessage(sessionId, words, sink)).outcome).toBe('queued')
    }
    const delivering =
      route === 'direct' ? host.send(sessionId, words, sink) : host.pause('resume', sink)
    try {
      await started
      await host.setApiKey('claude', 'fictional-key-after', id)
      release()
      await delivering
      await vi.waitFor(() => expect(host['slots'].get(sessionId)!.session).not.toBe(old))
      await vi.waitFor(() =>
        expect(
          host['deps'].store
            .events(sessionId)
            .filter(({ event }) => event.type === 'user_turn' && event.text === words),
        ).toHaveLength(1),
      )
      expect(oldSend).not.toHaveBeenCalled()
    } finally {
      release()
      host['prepareTurnBlock'] = prepare
    }
  },
)
