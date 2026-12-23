import type { AgentToolAnswer } from '@brobot2/runtime'
import { expect, it, vi } from 'vitest'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { RecordingSink } from './lib/host-fixture'
import { create, fixture } from './lib/a-server-conversation'

const UNREACHABLE = 'the server that conversation runs on cannot be reached just now'
const NOT_STARTED = 'This conversation did not start: its server cannot be reached just now.'
const SAID_NOT_STARTED = 'it could not start: its server cannot be reached just now.'
const DENIED = 'someone@build-box: Permission denied (publickey).'

interface OnAServer {
  readonly connectionId: string
  /** What a conversation's ledger holds, oldest first. */
  readonly eventsOf: (conversation: string) => readonly unknown[]
  /** A second conversation on the server, for the asker to reach. */
  readonly there: string
  readonly nextLink: ReturnType<typeof fixture>['nextLink']
  /** The asker, also on that server, calls one of its tools, as its provider would. */
  readonly call: (name: ToolName, args: Record<string, unknown>) => Promise<AgentToolAnswer>
  /** Where the conversation there stands, after a status check when asked for one. */
  readonly stateOf: (check?: boolean) => Promise<string | undefined>
}

async function onAServer(run: (on: OnAServer) => Promise<void>): Promise<void> {
  const { host, world, connection, nextLink, close } = fixture('normal')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const asker = await create(app, sink, connection.id)
    const there = await create(app, sink, connection.id)
    const tools = agentToolsFor(app, asker).tools
    await run({
      connectionId: connection.id,
      eventsOf: (conversation) => world.store.events(conversation).map(({ event }) => event),
      there,
      nextLink,
      call: (name, args) => tools.find((one) => one.name === name)!.call(args),
      stateOf: async (check = false) => {
        const looked = (await executeRuntimeCommand(app, sink, {
          kind: 'look',
          sessionId: there,
          ...(check ? { checkStatus: true } : {}),
        })) as { liveness?: { state?: string } }
        return looked.liveness?.state
      },
    })
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
}

it('a message to a conversation whose server went down says so, and goes once the server is back', () =>
  onAServer(async ({ there, nextLink, call, stateOf }) => {
    // The server restarts: its link drops, and the conversations it ran are gone with it.
    nextLink(true).close()
    await vi.waitFor(async () => expect(await stateOf()).toBe('disconnected'))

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
    await vi.waitFor(async () => expect(await stateOf(true)).not.toBe('disconnected'))
    const sent = await call('message_agent', { agent: there, text: 'What time is it there?' })
    expect(sent.structured).toMatchObject({ outcome: 'ok' })
  }))

it('a message that has to start a conversation again on a server that is down is kept, and says the server cannot be reached', () =>
  onAServer(async ({ there, nextLink, call, stateOf }) => {
    // The server restarted while nobody looked; the check finds the conversation gone there.
    nextLink(true)
    await vi.waitFor(async () => expect(await stateOf(true)).toBe('ended'))

    // Then it goes down: starting the conversation again cannot reach it.
    nextLink(true).close()
    // The words are kept for its next start, and the asker is told why it did not start.
    const kept = await call('message_agent', { agent: there, text: 'What time is it there?' })
    expect(kept.structured).toMatchObject({
      outcome: 'ok',
      receipt: {
        recipient: {
          state: { kind: 'cannot-run', cause: { reason: expect.stringContaining(NOT_STARTED) } },
        },
      },
    })
    expect(kept.text).toContain(SAID_NOT_STARTED)
    expect(kept.text).toContain(
      "BroCrew tries once to start it when the server is back, and delivers this then. If that fails, or BroCrew restarts first, this is kept and goes with the next message to W2, so don't send it again.",
    )
  }))

it('a give that starts a new conversation on a server that is down says why, and the same address starts it once the server is back', () =>
  onAServer(async ({ connectionId, nextLink, call, eventsOf }) => {
    // The link says why it closed, as ssh does on its last line.
    nextLink(true).close(new Error(DENIED))

    const given = await call('give_work', {
      profile: 'brobot',
      to: 'new',
      conversation_title: 'Clock check',
      title: 'Report the time there',
      brief: 'Run date and say what it prints.',
      definition_of_done: 'The time is reported.',
      connectionId,
      model: 'fake-codex-a',
    })
    // The work is kept in the one conversation it made, and the giver is told to use that one.
    expect(given.structured).toMatchObject({
      outcome: 'ok',
      receipt: { recipient: { state: { kind: 'cannot-run' } } },
    })
    expect(given.text).toContain(SAID_NOT_STARTED)
    expect(given.text).toContain(DENIED)
    expect(given.text).toContain(
      "BroCrew tries once to start it when the server is back. If that fails, or BroCrew restarts first, the next message to this address starts it, so don't give it again.",
    )

    // Back up, and before the app's own check a message to that address starts it: it takes the
    // kept task.
    nextLink(true)
    const owner = (given.structured as { agent: string }).agent
    const sent = await call('message_agent', { agent: owner, text: 'The server is back.' })
    expect(sent.structured).toMatchObject({ outcome: 'ok' })
    expect(sent.text).not.toContain('could not start')
    await vi.waitFor(() =>
      expect(JSON.stringify(eventsOf(owner))).toContain('Run date and say what it prints.'),
    )
  }))
