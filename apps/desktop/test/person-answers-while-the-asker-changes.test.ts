import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { archivedConversationsIn } from '../src/main/archived-file'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { giverStallNotices } from './helpers/giver-notice-host'
import { givePagesAndWaitForStall } from './lib/give-fixture'
import { heldTurnHostFixture } from './lib/held-turn-provider'
import { deferred } from './helpers/quit-open-list-cases'
import { callAs } from './helpers/call-tool'
import {
  ObservedProviderLaunches,
  RecordingSink,
  fixtureTurnCounts,
  settleFixtureTurns,
  waitFor,
} from './lib/host-fixture'

describe('person answers while the asker changes', () => {
  let fixture: ReturnType<typeof heldTurnHostFixture>
  let host: RuntimeHost
  let giver: string
  let asker: string
  const piece = 'W1.1'
  let releaseResume: (() => void) | undefined
  let gatedProbe: Promise<void> | undefined
  const pending: Promise<unknown>[] = []

  beforeEach(async () => {
    fixture = heldTurnHostFixture('brobot2-person-queue-interleavings', 7_654_321)
    host = fixture.host
    const { store, root, window } = fixture
    const { turnsIn } = fixtureTurnCounts(() => store)
    const given = await givePagesAndWaitForStall(
      { host, root, window },
      () => settleFixtureTurns(2, 30),
      (id) => giverStallNotices(store, id),
      turnsIn,
    )
    giver = given.brobot
    asker = given.ada
  })

  afterEach(async () => {
    releaseResume?.()
    await Promise.allSettled([gatedProbe, ...pending.splice(0)])
    releaseResume = undefined
    gatedProbe = undefined
    vi.restoreAllMocks()
    await fixture.cleanUp()
  })

  const ask = async (kind: 'to-do' | 'question'): Promise<string> => {
    const result =
      kind === 'to-do'
        ? await callAs(host, asker, 'request_action', { piece, action: 'Check the sample report.' })
        : await callAs(host, asker, 'ask_question', {
            piece,
            question: 'Which sample should I keep?',
            who_answers: 'a-person',
          })
    if (result.outcome !== 'ok' || typeof result.question !== 'string') {
      throw new Error(JSON.stringify(result))
    }
    return result.question
  }

  const waitingIds = async () => {
    const queue = await host.personsQueue()
    if ('refused' in queue) throw new Error(queue.refused)
    if (queue.questions === null) throw new Error('The question queue could not be read.')
    return queue.questions.rows.map((row) => row.request.requestId)
  }

  const decisions = (id: string) =>
    fixture.store
      .events(asker)
      .filter(({ event }) => event.type === 'user_decision' && event.requestId === id)

  const seenByWorker = (id: string) =>
    fixture.store
      .events(asker)
      .filter(({ event }) => event.type === 'user_turn' && event.text.includes(id))

  const answerQuestion = (id: string, window = fixture.window) =>
    host.respondUserInput(
      asker,
      id,
      { kind: 'answer', answers: { answer: 'Keep the first sample.' } },
      window,
    )

  function observe<T>(operation: Promise<T>): Promise<T> {
    // Keep an early rejection observed while the test is still checking the paused state.
    void operation.catch(() => undefined)
    pending.push(operation)
    return operation
  }

  function whileResuming(probe: () => Promise<void>): Promise<void> {
    gatedProbe = runDuringResume(probe)
    return gatedProbe
  }

  async function runDuringResume(probe: () => Promise<void>): Promise<void> {
    await host.close(asker, fixture.window)
    const gate = deferred()
    releaseResume = gate.resolve
    const resume = ObservedProviderLaunches.prototype.resume
    const paused = vi
      .spyOn(ObservedProviderLaunches.prototype, 'resume')
      .mockImplementationOnce(async function (
        this: ObservedProviderLaunches,
        ...args: Parameters<typeof resume>
      ) {
        await gate.promise
        return resume.apply(this, args)
      })
    const starting = observe(
      host.send(asker, 'Carry on with the fictional report.', fixture.window),
    )
    try {
      await waitFor(() => paused.mock.calls.length > 0, 'the worker to enter resume')
      await probe()
    } finally {
      gate.resolve()
      await starting
    }
  }

  it('accepts only one of two person answers before the same resume lands', async () => {
    const question = await ask('question')
    const untouched = await ask('to-do')
    expect(await waitingIds()).toEqual(expect.arrayContaining([question, untouched]))
    let first: ReturnType<typeof answerQuestion> | undefined
    await whileResuming(async () => {
      first = observe(answerQuestion(question))
      expect(decisions(question)).toHaveLength(0)
      const second = await answerQuestion(question, new RecordingSink('webContents:2'))
      expect(second).toMatchObject({ outcome: 'refused', stillOpen: false })
    })
    expect(await first).toMatchObject({ outcome: 'taken' })
    expect(decisions(question)).toHaveLength(1)
    expect(await waitingIds()).not.toContain(question)
    expect(await waitingIds()).toContain(untouched)
    await waitFor(() => seenByWorker(question).length === 1, 'one answer for the worker')
  })

  async function archiveAnAsker(): Promise<string> {
    const question = await ask('question')
    expect(await waitingIds()).toContain(question)
    expect(await host.archiveConversation(asker)).toMatchObject({ done: true })
    expect(host.whenItWasArchived(asker)).toEqual(expect.any(Number))
    expect(await waitingIds()).not.toContain(question)
    return question
  }

  it('records the stale-window decision before the worker receives the answer', async () => {
    const question = await archiveAnAsker()

    expect(await answerQuestion(question)).toMatchObject({ outcome: 'taken' })
    expect(decisions(question)).toHaveLength(1)
    expect(seenByWorker(question)).toHaveLength(0)
    expect(
      fixture.store.messagesWaitingIn(asker).filter((row) => row.text.includes(question)),
    ).toHaveLength(1)
  })

  it('starts and unarchives the asker when a person answers from a stale window', async () => {
    const question = await archiveAnAsker()
    const priorHandles = fixture.handles.length
    const turnEnd = deferred()
    fixture.turnEnds.held = turnEnd.promise
    fixture.turnEnds.release = turnEnd.resolve

    expect(await answerQuestion(question)).toMatchObject({ outcome: 'taken' })
    await waitFor(
      () => seenByWorker(question).length === 1,
      'the archived asker to receive its answer',
    )
    const started = fixture.handles.slice(priorHandles)
    expect(started.map((handle) => handle.status())).toEqual(['working'])
    expect(host.whenItWasArchived(asker)).toBeNull()
    expect(archivedConversationsIn(fixture.db).has(asker)).toBe(false)
  })

  it('keeps the pending to-do answer when the in-progress resume prevents taking back its piece', async () => {
    const todo = await ask('to-do')
    expect(await waitingIds()).toContain(todo)
    let answer: ReturnType<RuntimeHost['answerAction']> | undefined
    await whileResuming(async () => {
      answer = observe(host.answerAction(asker, todo, true, 'The report is ready.', fixture.window))
      expect(decisions(todo)).toHaveLength(0)
      const tookBack = await callAs(host, giver, 'withdraw_task', { piece })
      expect(tookBack).toMatchObject({
        outcome: 'refused',
        rail: 'that-conversation-has-not-started',
      })
      expect(await waitingIds()).toContain(todo)
    })
    expect(await answer).toMatchObject({ outcome: 'taken' })
    expect(decisions(todo)).toHaveLength(1)
    expect(await waitingIds()).not.toContain(todo)
    await waitFor(() => seenByWorker(todo).length === 1, 'one to-do answer for the worker')
  })

  it('delivers a kept to-do answer once on the next successful start', async () => {
    const todo = await ask('to-do')
    expect(await waitingIds()).toContain(todo)
    await host.close(asker, fixture.window)
    const resume = vi
      .spyOn(ObservedProviderLaunches.prototype, 'resume')
      .mockRejectedValueOnce(new Error('The fictional provider did not start.'))
    try {
      const answer = await host.answerAction(asker, todo, true, null, fixture.window)
      expect(answer).toMatchObject({
        outcome: 'taken',
        reason: expect.stringContaining('next start'),
      })
      expect(decisions(todo)).toHaveLength(1)
      expect(await waitingIds()).not.toContain(todo)
      expect(seenByWorker(todo)).toHaveLength(0)
      expect(
        fixture.store.messagesWaitingIn(asker).filter((row) => row.text.includes(todo)),
      ).toHaveLength(1)
    } finally {
      resume.mockRestore()
    }
    await host.send(asker, 'Continue with the fictional report.', fixture.window)
    await waitFor(() => seenByWorker(todo).length === 1, 'the kept answer on the next start')
    expect(decisions(todo)).toHaveLength(1)
    expect(
      fixture.store.messagesWaitingIn(asker).filter((row) => row.text.includes(todo)),
    ).toHaveLength(0)
  })
})
