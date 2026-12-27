import { expect, it } from 'vitest'
import type { PersistedEventInfo, TranscriptEvent } from '../src/shared/conversation-events'
import { routedRequestsFold } from '../src/shared/questions'
import { deriveRoutedRequests } from './helpers/derive-routed-requests'

/**
 * A kept routed fold is carried forward by the rows written after it, however long the ledger is,
 * so a long conversation is not folded whole again on main each time one of its waits moves.
 */

const at = (ordinal: number, event: TranscriptEvent): PersistedEventInfo =>
  ({ ordinal, at: 1_000 + ordinal, event }) as unknown as PersistedEventInfo

const asked = (requestId: string, extra: Record<string, unknown> = {}): TranscriptEvent =>
  ({
    type: 'question_asked',
    requestId,
    prompt: 'Which fictional tone?',
    questions: [{ id: 'answer', prompt: 'Which fictional tone?', options: [] }],
    ...extra,
  }) as TranscriptEvent

function aLongLedger(): PersistedEventInfo[] {
  const events: TranscriptEvent[] = [{ type: 'launched' } as TranscriptEvent]
  for (let n = 0; n < 600; n++) {
    const id = `r${n}`
    events.push(
      n % 7 === 0 ? asked(id, { passedUpFrom: `up${n}` }) : asked(id, { piece: `p${n % 5}` }),
    )
    events.push({ type: 'request_routed', requestId: id, to: 'a-person' } as TranscriptEvent)
    if (n % 3 === 0)
      events.push({ type: 'user_decision', requestId: id, outcome: 'answered' } as TranscriptEvent)
    if (n % 11 === 0) events.push({ type: 'request_escalated', requestId: id } as TranscriptEvent)
    if (n % 50 === 0) events.push({ type: 'status', state: 'ended' } as TranscriptEvent)
    if (n % 41 === 0) events.push({ type: 'work_closed', piece: `p${n % 5}` } as TranscriptEvent)
  }
  events.push({ type: 'request_routed', requestId: 'r1', to: 'a-person' } as TranscriptEvent)
  return events.map((event, ordinal) => at(ordinal, event))
}

it('a fold carried on row by row answers as a whole fold of the same rows, at every step', () => {
  const ledger = aLongLedger()
  expect(ledger.length).toBeGreaterThan(1_024)
  const fold = routedRequestsFold('c')
  const given: {
    readonly upTo: number
    readonly answer: readonly unknown[]
    readonly copy: string
  }[] = []
  for (let n = 0; n < ledger.length; n++) {
    fold.add(ledger[n]!)
    if (n % 97 === 0 || n === ledger.length - 1) {
      const answer = fold.answer()
      expect(answer).toEqual(deriveRoutedRequests('c', ledger.slice(0, n + 1)))
      given.push({ upTo: n, answer, copy: JSON.stringify(answer) })
    }
  }
  // An answer already given is not changed by the rows added after it.
  for (const one of given) expect(JSON.stringify(one.answer)).toBe(one.copy)
  // A passed-up copy still open is closed in the answer, and a row added later still finds it open.
  expect(
    given.at(-1)!.answer.some((one) => (one as { state: string }).state === 'forwarding-retired'),
  ).toBe(true)
})

it('a routing that is no well-formed routing is told to the add that read it', () => {
  const fold = routedRequestsFold('c')
  const told: number[] = []
  fold.add(
    at(1, { type: 'request_routed', requestId: 'r', to: 'nobody' } as unknown as TranscriptEvent),
    (ordinal) => told.push(ordinal),
  )
  expect(told).toEqual([1])
  expect(fold.answer()).toEqual([])
})
