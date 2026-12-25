import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

const WORDS = 'Water the fictional plants.'

afterEach(() => {
  vi.restoreAllMocks()
})

const settled = () => new Promise((done) => setTimeout(done, 300))

/** Idle conversations on a server, and one on this computer that writes to them. */
async function idleOnAServer(provider: 'codex' | 'claude', many = 1) {
  const f = fixture('normal', [], undefined, provider)
  const app = f.host()
  const sink = new RecordingSink('webContents:1')
  const command = (one: object) => executeRuntimeCommand(app, sink, one)
  const ids: string[] = []
  for (let n = 0; n < many; n++)
    ids.push(await create(app, sink, f.connection.id, undefined, provider))
  const helper = await create(app, sink, `${provider}:sign-in`, undefined, provider)
  const sent = vi.spyOn(FakeSessionHandle.prototype, 'send')
  const callAs = (who: string, name: ToolName, args: Record<string, unknown>) =>
    agentToolsFor(app, who)
      .tools.find((one) => one.name === name)!
      .call(args)
  const loseTheServer = async () => {
    f.loseTheLinkUnnoticed()
    await vi.waitFor(async () => {
      for (const id of ids)
        expect((await app.look(id, sink, false)).liveness.state).toBe('disconnected')
    })
  }
  return {
    f,
    app,
    ids,
    id: ids[0]!,
    sent,
    command,
    /** How often the words reached a provider. */
    arrived: (words = WORDS) => sent.mock.calls.filter(([text]) => text.includes(words)).length,
    held: (id = ids[0]!) => f.world.store.messagesWaitingIn(id).length,
    fromAnAgent: (id = ids[0]!, text = WORDS) =>
      callAs(helper, 'message_agent', { agent: id, text }),
    /** Written while everything is paused, so it waits; the server is lost, and Resume finds it away. */
    writtenUnderPause: async (write: () => Promise<unknown>) => {
      await command({ kind: 'pause', act: 'pause' })
      await write()
      await loseTheServer()
      await command({ kind: 'pause', act: 'resume' })
      await settled()
    },
    /** Its helper replies to the work it gave, while its server is away. */
    aReply: async () => {
      const given = await callAs(ids[0]!, 'give_work', {
        profile: 'brobot',
        to: helper,
        title: 'Plants',
        brief: 'Look after the plants.',
        definition_of_done: 'They are wet.',
      })
      await settled()
      await loseTheServer()
      const replied = await callAs(helper, 'reply_to_parent', {
        piece: (given.structured as { label: string }).label,
        outcome: 'done',
        summary: WORDS,
      })
      expect(replied.structured).toMatchObject({ outcome: 'ok' })
    },
    /** Its helper answers its question, while its server is away. */
    anAnswer: async () => {
      const { structured } = await callAs(ids[0]!, 'ask_question', {
        who_answers: 'an-agent',
        agent: helper,
        question: 'Which plants?',
      })
      await settled()
      await loseTheServer()
      await callAs(helper, 'answer_question', {
        question: (structured as { question: string }).question,
        answers: [{ part: 'answer', answer: [WORDS] }],
      })
    },
    aNotice: async () => {
      await loseTheServer()
      app['ledgerWrites'].holdUntilItStarts(ids[0]!, WORDS, {})
    },
    loseTheServer,
    serverIsBack: async () => {
      f.nextLink()
      await app.recheckDisconnectedServers()
      await settled()
    },
    done: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    },
  }
}

describe.each(['codex', 'claude'] as const)('held for an idle conversation: %s', (provider) => {
  const on = async (
    then: (w: Awaited<ReturnType<typeof idleOnAServer>>) => Promise<void>,
    many = 1,
  ) => {
    const w = await idleOnAServer(provider, many)
    try {
      await then(w)
    } finally {
      await w.done()
    }
  }

  it.each(['a person', 'an agent', 'a reply', 'an answer', 'a notice'] as const)(
    'goes once: %s',
    (what) =>
      on(async (w) => {
        if (what === 'a person')
          await w.writtenUnderPause(() =>
            w.command({ kind: 'queueMessage', sessionId: w.id, text: WORDS }),
          )
        else if (what === 'an agent') await w.writtenUnderPause(() => w.fromAnAgent())
        else if (what === 'a reply') await w.aReply()
        else if (what === 'an answer') await w.anAnswer()
        else await w.aNotice()
        expect(w.held()).toBe(1)
        expect(w.arrived()).toBe(0)
        await w.serverIsBack()
        expect(w.arrived()).toBe(1)
        expect(w.held()).toBe(0)
        await w.app.recheckDisconnectedServers()
        await settled()
        expect(w.arrived()).toBe(1)
      }),
  )

  it('goes once when the server is lost twice', () =>
    on(async (w) => {
      await w.writtenUnderPause(() => w.fromAnAgent())
      w.f.nextLink()
      w.f.loseTheLinkUnnoticed()
      await w.app.recheckDisconnectedServers()
      expect(w.held()).toBe(1)
      await w.serverIsBack()
      expect(w.arrived()).toBe(1)
      expect(w.held()).toBe(0)
    }))

  it('goes once in each of several, and nothing goes in one that holds nothing', () =>
    on(async (w) => {
      await w.writtenUnderPause(async () => {
        for (const id of w.ids.slice(1)) await w.fromAnAgent(id, `${WORDS} ${id}`)
      })
      await w.serverIsBack()
      await vi.waitFor(() =>
        expect(w.ids.map((id) => w.arrived(`${WORDS} ${id}`))).toEqual([0, 1, 1, 1]),
      )
      expect(w.arrived()).toBe(3)
    }, 4))

  it('waits under Pause and goes after Resume', () =>
    on(async (w) => {
      await w.command({ kind: 'pause', act: 'pause' })
      await w.fromAnAgent()
      await w.loseTheServer()
      await w.serverIsBack()
      expect(w.arrived()).toBe(0)
      await w.command({ kind: 'pause', act: 'resume' })
      await vi.waitFor(() => expect(w.arrived()).toBe(1))
    }))

  it('goes in one a person stopped before, as after Resume', () =>
    on(async (w) => {
      const handle = (await w.f.start.mock.results[0]!.value) as FakeSessionHandle
      handle.holdNextTurn()
      await w.command({ kind: 'send', sessionId: w.id, text: 'Look out of the window.' })
      const { store } = w.f.world
      await vi.waitFor(() => expect(store.theOpenTurn(w.id)).not.toBeNull())
      await w.command({ kind: 'interrupt', sessionId: w.id })
      await vi.waitFor(() => expect(store.theOpenTurn(w.id)).toBeNull())
      expect(store.lastAskToStop(w.id)).toMatchObject({ by: 'a-person' })
      await w.writtenUnderPause(() => w.fromAnAgent())
      await w.serverIsBack()
      await vi.waitFor(() => expect(w.arrived()).toBe(1))
      expect(w.held()).toBe(0)
    }))

  it('goes once when the link broke as it was sent and it never arrived', () =>
    on(async (w) => {
      const handle = (await w.f.start.mock.results[0]!.value) as FakeSessionHandle
      handle.holdNextTurn()
      await w.command({ kind: 'send', sessionId: w.id, text: 'Look out of the window.' })
      await w.fromAnAgent()
      expect(w.held()).toBe(1)
      // It leaves as its turn comes, and the server is lost before it has said anything.
      const left = deferredRelease()
      w.f.dropNextInput(() => left.release())
      handle['machine'].completeTurn('completed')
      await left.promise
      await w.loseTheServer()
      await settled()
      await w.serverIsBack()
      await vi.waitFor(() => expect(w.arrived()).toBe(1))
      expect(w.held()).toBe(0)
    }))

  it('is not tried again at each return when the provider refused it', () =>
    on(async (w) => {
      await w.writtenUnderPause(() => w.fromAnAgent())
      w.sent.mockRejectedValueOnce(new Error('Fictional: this message is refused.'))
      await w.serverIsBack()
      expect(w.arrived()).toBe(1)
      await w.loseTheServer()
      await w.serverIsBack()
      expect(w.arrived()).toBe(1)
    }))
})
