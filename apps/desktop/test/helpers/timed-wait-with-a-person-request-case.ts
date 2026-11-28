import { expect, it } from 'vitest'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import { settle } from './persisted-wait-revision-cases'

interface TimedWaitContext {
  host(): RuntimeHost
  store(): SessionStore
  create(): Promise<{ owner: string; work: { piece: string; label: string } }>
  waiting(owner: string, piece: string, on?: Record<string, unknown>): void
  now(): number
  advanceTo(at: number): void
  cycle(): Promise<void>
}

const theTimeHasCome = (context: TimedWaitContext, owner: string) =>
  context
    .store()
    .events(owner)
    .filter(
      ({ event }) =>
        event.type === 'message_queued' &&
        event.appNotice === 'a-work-wait-needs-attention' &&
        JSON.stringify(event).includes('the time it was waiting for has come'),
    )

/**
 * 🔴 799 · a conversation that owes the person an answer elsewhere still wakes when its own timed
 * wait comes due: W1 decided a timed wait fires at its time, whatever is open to the person.
 */
export function registerTimedWaitWithAPersonRequestCase(context: TimedWaitContext): void {
  it('wakes an expired timed wait while the conversation has an open request to the person', async () => {
    const { owner, work } = await context.create()
    const record = (event: TranscriptEvent) =>
      (
        context.host() as unknown as {
          writeIntoItsLedger(owner: string, event: TranscriptEvent): void
        }
      ).writeIntoItsLedger(owner, event)
    record({
      type: 'question_asked',
      requestId: 'fictional-install-check',
      prompt: 'Install the fictional build?',
      questions: [{ id: 'part', prompt: 'Is it installed?', options: [] }],
    } as TranscriptEvent)
    record({
      type: 'request_routed',
      requestId: 'fictional-install-check',
      to: 'a-person',
    } as TranscriptEvent)
    context.waiting(owner, work.piece, { kind: 'time', at: context.now() - 1 })

    await context.cycle()

    expect(theTimeHasCome(context, owner)).toHaveLength(1)
  })

  // W1 (19:16Z): the agent's newest word decides. Sara asked the person about a piece at 12:58 and
  // set a timed wait on that same piece at 18:22; the wait wakes at its time. A request made after
  // the wait still holds the piece (the older-expired-line case in a-work-wait-is-reconciled).
  it('wakes a timed wait set after a request to the person about the same piece', async () => {
    const { owner, work } = await context.create()
    const ask = agentToolsFor(context.host(), owner).tools.find(
      (one) => one.name === 'ask_question',
    )!
    const asked = (
      await ask.call({
        piece: work.label,
        who_answers: 'a-person',
        question: 'Is the fictional build installed?',
      })
    ).structured as Record<string, unknown>
    expect(asked).toMatchObject({ outcome: 'ok' })
    context.advanceTo(context.now() + 60_000)
    context.waiting(owner, work.piece, { kind: 'time', at: context.now() + 1_000 })
    context.advanceTo(context.now() + 2_000)

    await context.cycle()

    expect(theTimeHasCome(context, owner)).toHaveLength(1)
  })

  // W1 (19:44Z): the same rule for a question to another agent (Felix's case, from f3e7289e).
  const askAnotherAgent = async (owner: string, piece: string) => {
    const other = await context.create()
    const asked = await agentToolsFor(context.host(), owner)
      .tools.find((one) => one.name === 'ask_question')!
      .call({
        piece,
        who_answers: 'an-agent',
        agent: other.work.label,
        question: 'Does the fictional sample result match?',
        interrupt: false,
      })
    expect(asked.structured).toMatchObject({ outcome: 'ok' })
    expect(context.store().routedRequestsOf(owner)).toHaveLength(1)
  }
  const backstop = async (owner: string, label: string, at: number) => {
    const accepted = await agentToolsFor(context.host(), owner)
      .tools.find((one) => one.name === 'update_work')!
      .call({
        piece: label,
        status: 'Check again at the backstop.',
        on: { time: new Date(at).toISOString() },
      })
    expect(accepted.structured).toMatchObject({ outcome: 'ok' })
  }

  it('wakes a timed backstop set after an open question to another agent about the same piece', async () => {
    const { owner, work } = await context.create()
    await askAnotherAgent(owner, work.label)
    await settle()
    context.advanceTo(context.now() + 60_000)
    const at = context.now() + 60_000
    await backstop(owner, work.label, at)
    await context.cycle()
    expect(theTimeHasCome(context, owner)).toHaveLength(0)

    context.advanceTo(at)
    await context.cycle()

    expect(theTimeHasCome(context, owner)).toHaveLength(1)
  })

  it('a question to another agent asked after the timed backstop still holds the piece', async () => {
    const { owner, work } = await context.create()
    const at = context.now() + 60_000
    await backstop(owner, work.label, at)
    context.advanceTo(context.now() + 1_000)
    await askAnotherAgent(owner, work.label)
    await settle()

    context.advanceTo(at)
    await context.cycle()

    expect(theTimeHasCome(context, owner)).toHaveLength(0)
  })
}
