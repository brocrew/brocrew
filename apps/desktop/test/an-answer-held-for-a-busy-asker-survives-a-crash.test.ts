import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import type { ToolName } from '../src/main/runtime/agent-tools'
import { HandleKeepingRuntime } from './helpers/handle-keeping-runtime'
import { waitFor } from './lib/host-fixture'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { theFirstFreeName } from './lib/the-first-free-name'

describe('an answer held behind its asker’s running turn, then the app stops', () => {
  const world = aToolWatchingWorld({
    prefix: 'held-answer',
    clockStart: 9_000_000,
    approvalMode: 'auto',
    makeRuntime: (provider, parts) =>
      new HandleKeepingRuntime(provider, parts.handles, parts.issued),
  })
  const { personOpens } = world
  const callOn = (sessionId: string, name: ToolName, args: Record<string, unknown>) =>
    world.toolsOf(sessionId).call(name, args)

  const words = 'Use the schema in the archive'

  /** Ada asks Bo, then works on; Bo's answer is held behind Ada's running turn. */
  const anAnswerHeldBehindItsAsker = async (): Promise<{ ada: string; bo: string; id: string }> => {
    const ada = await personOpens('default')
    const adaHandle = world.handles.at(-1)!
    const bo = await personOpens('reviewer')
    const asked = await callOn(ada, 'ask_question', {
      who_answers: 'an-agent',
      agent: bo,
      question: 'Which schema do you use?',
    })
    expect(asked.outcome, JSON.stringify(asked)).toBe('ok')
    const id = asked.question as string
    adaHandle.holdNextTurn()
    await world.host.send(ada, 'carry on with the migration meanwhile', world.window)
    await waitFor(() => adaHandle.status() === 'working', 'Ada’s turn to be running')
    const answered = await callOn(bo, 'answer_question', {
      question: id,
      asked_by: ada,
      answers: [{ part: 'answer', answer: [words] }],
    })
    expect(answered, JSON.stringify(answered)).toMatchObject({
      outcome: 'ok',
      receipt: { recipient: { state: { kind: 'queued' } } },
    })
    expect(world.store.messagesWaitingIn(ada).some((row) => row.text.includes(words))).toBe(true)
    return { ada, bo, id }
  }

  const stateOf = (ada: string, id: string): string | undefined =>
    world.store.routedRequestsOf(ada).find((row) => row.requestId === id)?.state
  const stillComing = (ada: string): boolean =>
    world.store.messagesWaitingIn(ada).some((row) => row.text.includes(words))
  const rowsAbout = (conversation: string, id: string, after: number): TranscriptEvent[] =>
    world.store
      .events(conversation)
      .filter((entry) => entry.ordinal >= after && JSON.stringify(entry.event).includes(id))
      .map((entry) => entry.event)

  it('after a crash, the answer still reaches the asker, or its answerer is told it did not', async () => {
    const { ada, bo, id } = await anAnswerHeldBehindItsAsker()
    const boBefore = world.store.nextOrdinal(bo)

    // The app is killed while Ada's turn runs. The next launch opens its own store on the same file.
    world.store = createSessionStore(world.db, world.tick, undefined, theFirstFreeName)
    world.host = world.buildHost()

    expect(stateOf(ada, id), 'the premise: the question reads answered').toBe('answered')
    const reachesAda = stillComing(ada)
    const boIsTold = rowsAbout(bo, id, boBefore).length > 0
    expect(
      { reachesAda, boIsTold },
      'the question reads answered, the only copy of the answer was dropped, and nobody is told',
    ).not.toEqual({ reachesAda: false, boIsTold: false })
  })

  it('control: after a quit, the same held answer is kept for the asker’s next start', async () => {
    const { ada, id } = await anAnswerHeldBehindItsAsker()

    await world.host.closeAll()
    world.store = createSessionStore(world.db, world.tick, undefined, theFirstFreeName)
    world.host = world.buildHost()

    expect(stateOf(ada, id)).toBe('answered')
    expect(stillComing(ada)).toBe(true)
  })
  it('lead: a message one agent sent to a busy agent, dropped by a crash, is not said to its sender', async () => {
    const ada = await personOpens('default')
    const adaHandle = world.handles.at(-1)!
    const bo = await personOpens('reviewer')
    adaHandle.holdNextTurn()
    await world.host.send(ada, 'carry on with the migration meanwhile', world.window)
    await waitFor(() => adaHandle.status() === 'working', 'Ada’s turn to be running')
    const note = 'The archive schema moved to v2, use that one'
    const sent = await callOn(bo, 'message_agent', { agent: ada, text: note })
    expect(sent, JSON.stringify(sent)).toMatchObject({ outcome: 'ok' })
    expect(world.store.messagesWaitingIn(ada).some((row) => row.text.includes(note))).toBe(true)
    const boBefore = world.store.nextOrdinal(bo)

    world.store = createSessionStore(world.db, world.tick, undefined, theFirstFreeName)
    world.host = world.buildHost()

    const reachesAda = world.store.messagesWaitingIn(ada).some((row) => row.text.includes(note))
    const boIsTold = world.store.nextOrdinal(bo) > boBefore
    expect({ reachesAda, boIsTold }).not.toEqual({ reachesAda: false, boIsTold: false })
  })
})
