import type { AgentToolAnswer } from '@brobot2/runtime'
import { expect, it, vi } from 'vitest'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { create, fixture } from './lib/a-server-conversation'

/** A conversation calls one of its tools, as its provider would. */
function toolsOf(app: RuntimeHost, conversation: string) {
  const set = agentToolsFor(app, conversation)
  return async (name: ToolName, args: Record<string, unknown>): Promise<AgentToolAnswer> => {
    const tool = set.tools.find((one) => one.name === name)
    if (tool === undefined) throw new Error(`no such tool: ${name}`)
    return tool.call(args)
  }
}

const UNREACHABLE = 'the server that conversation runs on cannot be reached just now'
const NOT_STARTED = 'This conversation did not start: its server cannot be reached just now.'
const SAID_NOT_STARTED = 'it could not start: its server cannot be reached just now.'

async function stateOf(app: RuntimeHost, sink: RecordingSink, sessionId: string, check = false) {
  const looked = (await executeRuntimeCommand(app, sink, {
    kind: 'look',
    sessionId,
    ...(check ? { checkStatus: true } : {}),
  })) as { liveness?: { state?: string } }
  return looked.liveness?.state
}

it('a message to a conversation whose server went down says so, and goes once the server is back', async () => {
  const { host, world, connection, nextLink, close } = fixture('normal')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const asker = await create(app, sink, connection.id)
    const there = await create(app, sink, connection.id)
    const call = toolsOf(app, asker)

    // The server restarts: its link drops, and the conversations it ran are gone with it.
    nextLink(true).close()
    await vi.waitFor(async () => expect(await stateOf(app, sink, there)).toBe('disconnected'))

    const refused = await call('message_agent', { agent: there, text: 'What time is it there?' })
    expect(refused.structured).toMatchObject({
      outcome: 'refused',
      rail: 'that-server-cannot-be-reached',
    })
    expect(refused.text).toContain(UNREACHABLE)
    expect(refused.text).toContain('make the same call again in a minute or two')
    expect(refused.text).not.toContain('ask a person')

    // Back up: the check the app repeats every 30 seconds finds it, and the same call goes.
    nextLink(true)
    await vi.waitFor(async () =>
      expect(await stateOf(app, sink, there, true)).not.toBe('disconnected'),
    )
    const sent = await call('message_agent', { agent: there, text: 'What time is it there?' })
    expect(sent.structured).toMatchObject({ outcome: 'ok' })
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})

it('a message that has to start a conversation again on a server that is down is kept, and says the server cannot be reached', async () => {
  const { host, world, connection, nextLink, close } = fixture('normal')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const asker = await create(app, sink, connection.id)
    const there = await create(app, sink, connection.id)
    const call = toolsOf(app, asker)
    // The server restarted while nobody looked; the check finds the conversation gone there.
    nextLink(true)
    await vi.waitFor(async () => expect(await stateOf(app, sink, there, true)).toBe('ended'))

    // Then it goes down: starting the conversation again cannot reach it.
    nextLink(true).close()
    // The words are kept for its next start, and the asker is told why it did not start.
    const kept = await call('message_agent', { agent: there, text: 'What time is it there?' })
    expect(kept.structured).toMatchObject({
      outcome: 'ok',
      receipt: { recipient: { state: { kind: 'cannot-run', cause: { reason: NOT_STARTED } } } },
    })
    expect(kept.text).toContain(SAID_NOT_STARTED)
    expect(kept.text).toContain('send a message to W2')
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})

it('a give that starts a new conversation on a server that is down says the server cannot be reached', async () => {
  const { host, world, connection, nextLink, close } = fixture('normal')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const asker = await create(app, sink, connection.id)
    const call = toolsOf(app, asker)
    nextLink(true).close()

    const given = await call('give_work', {
      profile: 'brobot',
      to: 'new',
      conversation_title: 'Clock check',
      title: 'Report the time there',
      brief: 'Run date and say what it prints.',
      definition_of_done: 'The time is reported.',
      connectionId: connection.id,
      model: 'fake-codex-a',
    })
    // The work is kept in the one conversation it made, and the giver is told to use that one.
    expect(given.structured).toMatchObject({
      outcome: 'ok',
      receipt: { recipient: { state: { kind: 'cannot-run', cause: { reason: NOT_STARTED } } } },
    })
    expect(given.text).toContain(SAID_NOT_STARTED)
    expect(given.text).toContain('send a message to this address')
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})
