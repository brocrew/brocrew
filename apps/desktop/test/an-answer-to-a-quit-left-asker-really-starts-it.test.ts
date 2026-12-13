import { aToolWatchingWorld } from './lib/tool-watching-world'
import type { AgentState } from '../src/shared/agent-state-contracts'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'

describe('an answer to an asker the quit left open really starts it', () => {
  const world = aToolWatchingWorld({
    prefix: 'quit-asker',
    clockStart: 9_000_000,
    makeRuntime: (provider, { issued }) => new FakeRuntime(provider, { sessions: issued }),
  })
  const { personOpens } = world

  const callOn = async (
    sessionId: string,
    name: ToolName,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const set = agentToolsFor(world.host, sessionId)
    const tool = set.tools.find((one) => one.name === name)
    if (tool === undefined) throw new Error(`no such tool: ${name}`)
    return (await tool.call(args)).structured as Record<string, unknown>
  }

  const stateOf = (sessionId: string): AgentState | undefined =>
    world.host.agentCard(sessionId, THE_APP_ITSELF, sessionId)?.state

  async function waitFor(predicate: () => boolean, what: string): Promise<void> {
    for (let attempt = 0; attempt < 400; attempt++) {
      if (predicate()) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error(`timed out waiting for ${what}`)
  }

  it('the asker is WAITING ON THE PEER’S ANSWER right after a quit, with nothing running, and the peer’s answer starts it', async () => {
    const ada = await personOpens('default')
    const bo = await personOpens('reviewer')
    const asked = await callOn(ada, 'ask_question', {
      who_answers: 'an-agent',
      agent: bo,
      question: 'which schema do you use?',
    })
    expect(asked.outcome, JSON.stringify(asked)).toBe('ok')
    const id = asked.question as string

    // The quit, then the next launch with its own store object.
    await world.host.closeAll()
    world.store = createSessionStore(world.db, world.tick)
    world.host = world.buildHost()

    expect(world.host.sessionIds).not.toContain(ada)
    expect(world.host.sessionIds).not.toContain(bo)
    expect(stateOf(ada)).toMatchObject({ is: 'waiting-on-an-answer' })
    expect(stateOf(bo)).toMatchObject({
      is: 'owes-an-answer',
      to: [expect.stringContaining('Ada')],
    })

    await world.host.resumeSession(bo, world.window)
    const answered = await callOn(bo, 'answer_question', {
      question: id,
      asked_by: ada,
      answers: [{ part: 'answer', answer: ['still the one in schema.sql'] }],
    })
    expect(answered.outcome, JSON.stringify(answered)).toBe('ok')

    // A delivery that skipped the start would still leave words in the ledger, so read what only a
    // running asker shows: the host registered it and its turn is parked on the provider's card.
    await waitFor(() => world.host.sessionIds.includes(ada), 'the answer to start the asker')
    await waitFor(() => stateOf(ada)?.is === 'needs-you', 'the answer’s turn to reach the asker')
    expect(stateOf(ada)).toEqual({ is: 'needs-you' })
  })

  it.each([
    { case: 'failed hold', failHold: true },
    { case: 'saved hold', failHold: false },
  ])(
    'reads the decision and words after a $case and ordinary stopped Answer',
    async ({ failHold }) => {
      const asker = await personOpens('default')
      const answerer = await personOpens('reviewer')
      const asked = await callOn(asker, 'ask_question', {
        who_answers: 'an-agent',
        agent: answerer,
        question: 'Which schema do you use?',
      })
      expect(asked).toMatchObject({ outcome: 'ok', question: expect.any(String) })
      const question = asked.question as string
      await world.host.closeAll()
      world.store = createSessionStore(world.db, world.tick)
      world.host = world.buildHost()
      await world.host.resumeSession(answerer, world.window)
      expect(world.host.sessionIds).not.toContain(asker)
      expect(stateOf(asker)).toMatchObject({ is: 'waiting-on-an-answer' })
      expect(world.host.tookItsPlace(asker)).toBeNull()

      const words = 'Use the schema in the archive'
      const append = world.store.append.bind(world.store)
      const holdError = new Error('fictional answer queue write failed')
      const resumeError = new Error('fictional ordinary resume failure')
      let heldWrites = 0
      const hold = vi
        .spyOn(world.store, 'append')
        .mockImplementation((sessionId, ordinal, event, at) => {
          if (
            sessionId === asker &&
            event.type === 'message_queued' &&
            event.text.includes(words)
          ) {
            heldWrites += 1
            if (failHold) throw holdError
          }
          append(sessionId, ordinal, event, at)
        })
      const resume = vi.spyOn(FakeRuntime.prototype, 'resume').mockRejectedValueOnce(resumeError)
      let result: Record<string, unknown> | undefined
      let error: unknown
      try {
        result = await callOn(answerer, 'answer_question', {
          question,
          asked_by: asker,
          answers: [{ part: 'answer', answer: [words] }],
        })
      } catch (caught) {
        error = caught
      } finally {
        hold.mockRestore()
      }
      const resumeAttempts = resume.mock.calls.length
      resume.mockRestore()
      expect(heldWrites).toBe(1)

      // Use a new SQLite connection, without a Host that could supply the in-memory queue.
      const reopened = openDatabase(join(world.userData, 'brobot2.sqlite'))
      try {
        const fresh = createSessionStore(reopened, world.tick)
        const state = fresh.routedRequestsOf(asker).find((row) => row.requestId === question)?.state
        const decisions = fresh
          .events(asker)
          .filter(({ event }) => event.type === 'user_decision' && event.requestId === question)
        const waiting = fresh.messagesWaitingIn(asker).filter((row) => row.text.includes(words))
        const durable = { state, decisions: decisions.length, answers: waiting.length }
        const call = {
          resumeAttempts,
          outcome: result?.outcome,
          kept: result?.kept,
          error: error instanceof Error ? error.message : error,
        }

        if (failHold) {
          expect(durable, JSON.stringify(call)).toEqual({ state: 'open', decisions: 0, answers: 0 })
          expect(resumeAttempts).toBe(0)
          expect(result?.outcome).not.toBe('ok')
          expect(result?.kept).toBeUndefined()
        } else {
          expect(durable).toEqual({ state: 'answered', decisions: 1, answers: 1 })
          expect(resumeAttempts).toBe(1)
          expect(result).toMatchObject({
            outcome: 'ok',
            kept: expect.stringMatching(
              /^The answer is recorded and kept .*It could not be started now/,
            ),
          })
        }
      } finally {
        reopened.close()
      }
    },
  )
})
