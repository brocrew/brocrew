import { beforeEach, describe, expect, it } from 'vitest'
import { holdProviderNames } from '../src/renderer/src/lib/held-provider-names'
import { recordFacets } from '../src/renderer/src/lib/agent-state'
import { planAwaitsAGoAhead, startWordsFor } from '../src/renderer/src/lib/plan-mode'
import { createSessionRecord, type SessionRecord } from '../src/renderer/src/lib/session-record'
import { applyEvent } from '../src/renderer/src/lib/transcript'
import { carryForward, foldWindow } from '../src/renderer/src/lib/transcript-window'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { Provider } from '../src/shared/runtime-ipc'
import { holdTheCatalogue } from './lib/answered-catalogue'
import { createdSession } from './lib/created-session'

const ASKED: TranscriptEvent = { type: 'user_turn', text: 'plan the shelves' }
const CHECKLIST: TranscriptEvent = {
  type: 'plan_update',
  steps: [{ text: 'measure', status: 'pending' }],
}
const PLAN: TranscriptEvent = { type: 'plan_update', steps: [], body: '# Sort the shelves' }
const LEFT: TranscriptEvent = { type: 'user_command', command: 'left_plan_mode' }
const PLANS_AGAIN: TranscriptEvent = { type: 'user_command', command: 'entered_plan_mode' }

/** A planning conversation this window has read from the event numbered `from` on. */
function planning(
  events: TranscriptEvent[],
  { from = 0, provider = 'codex' as Provider } = {},
): SessionRecord {
  const record = createSessionRecord('sess_1')
  record.meta = { ...createdSession({ provider }), planNeedsGoAhead: true }
  record.phase = 'open'
  record.window.hasOlder = from > 0
  events.forEach((event, at) => applyEvent(record.control, event, 1_000 + at, from + at))
  return record
}

describe('a go-ahead waits for its plan', () => {
  beforeEach(holdTheCatalogue)

  it.each<[string, TranscriptEvent[], boolean]>([
    ['nothing has been said', [], false],
    ['it is still working the plan out', [ASKED], false],
    ['there is only a checklist', [ASKED, CHECKLIST], false],
    ['the plan is there', [ASKED, PLAN], true],
    ['a checklist follows the plan', [ASKED, PLAN, CHECKLIST], true],
    ['the person asks for changes to the plan', [ASKED, PLAN, ASKED], true],
    ['it plans again and only the old plan is there', [ASKED, PLAN, LEFT, PLANS_AGAIN], false],
    ['the second plan is there', [ASKED, PLAN, LEFT, PLANS_AGAIN, ASKED, PLAN], true],
  ])('%s', (_, events, waits) => {
    const record = planning(events)
    expect(planAwaitsAGoAhead(record)).toBe(waits)
    // The list says it waits for the person at the same moment.
    expect(recordFacets(record).needing).toBe(waits ? 'plan' : undefined)
  })

  it('stays on offer where the window cannot know', () => {
    // The start of the conversation is not read, and what is read says nothing of a plan.
    const unread = planning([ASKED], { from: 40 })
    expect(planAwaitsAGoAhead(unread)).toBe(true)
    expect(recordFacets(unread).needing).toBe('plan')
    // Read since planning was turned on again: known.
    expect(planAwaitsAGoAhead(planning([PLANS_AGAIN, ASKED], { from: 40 }))).toBe(false)
    // Before the providers have answered.
    holdProviderNames([])
    expect(planAwaitsAGoAhead(planning([ASKED]))).toBe(true)
  })

  it.each([
    ['a plan', [ASKED, PLAN], true],
    ['no plan', [ASKED], false],
  ])('is remembered when a long conversation lets go of its start: %s', (_, events, waits) => {
    const record = planning(events)
    record.control = foldWindow([], null, carryForward(record.control, []))
    record.window.hasOlder = true
    expect(planAwaitsAGoAhead(record)).toBe(waits)
  })

  it('never waits once planning is over', () => {
    const record = planning([ASKED, PLAN])
    record.meta = { ...record.meta!, planNeedsGoAhead: false }
    expect(planAwaitsAGoAhead(record)).toBe(false)
  })
})

describe('where no finished plan is recorded, starting work waits for an answer', () => {
  beforeEach(holdTheCatalogue)

  const SAID: TranscriptEvent = { type: 'assistant_message', text: 'Measure, then sort by size.' }
  const DONE: TranscriptEvent = { type: 'turn', state: 'completed' }
  const CARD: TranscriptEvent = {
    type: 'user_input_request',
    id: 'question-1',
    prompt: 'Which shelf?',
    questions: [],
  }
  const ASKS: TranscriptEvent = {
    type: 'question_asked',
    requestId: 'req_1',
    prompt: 'Which shelf?',
    questions: [],
  }
  const CUT_OFF: TranscriptEvent = {
    type: 'error',
    message: 'The answer reached the output limit.',
    fatal: false,
  }
  const start = (events: TranscriptEvent[], from = 0): string | undefined =>
    startWordsFor(planning(events, { from, provider: 'opencode' }))?.label

  it.each<[string, TranscriptEvent[], boolean]>([
    ['nothing has been said', [], false],
    ['it is still answering', [ASKED, SAID], false],
    ['it has answered', [ASKED, SAID, DONE], true],
    ['it has answered and works on the next message', [ASKED, SAID, DONE, ASKED], true],
    ['it says nothing', [ASKED, DONE], false],
    ['there is only a checklist', [ASKED, CHECKLIST, DONE], false],
    ['it was stopped', [ASKED, SAID, { type: 'turn', state: 'interrupted' }], false],
    ['it failed', [ASKED, SAID, { type: 'turn', state: 'failed' }], false],
    ['its answer was cut off', [ASKED, SAID, CUT_OFF, DONE], false],
    ['it asks and waits', [ASKED, SAID, CARD], false],
    ['its question ends the turn', [ASKED, SAID, CARD, DONE], false],
    ['it answers after its question', [ASKED, CARD, SAID, DONE], true],
    ['it leaves a question open', [ASKED, ASKS, SAID, DONE], false],
    ['it answers once the question is settled', [ASKED, ASKS, SAID, DONE, ASKED, SAID, DONE], true],
    ['only a helper spoke', [ASKED, { ...SAID, parentToolCallId: 'call-1' }, DONE], false],
    ['the answer is from before planning', [ASKED, SAID, DONE, PLANS_AGAIN], false],
    ['planning came while it answered', [ASKED, PLANS_AGAIN, SAID, DONE], false],
  ])('%s', (_, events, offered) => {
    expect(start(events)).toBe(offered ? 'Start work' : undefined)
  })

  it('never speaks of a plan', () => {
    const record = planning([ASKED, SAID, DONE], { provider: 'opencode' })
    const { label, message, note } = startWordsFor(record)!
    expect([label, message, note].join(' ')).not.toMatch(/\bplan\b/i)
    expect(note).toContain(message)
    expect(planAwaitsAGoAhead(record)).toBe(false)
    expect(recordFacets(record).needing).toBeUndefined()
  })

  it('stays on offer where the window cannot know, and is remembered over a release', () => {
    expect(start([ASKED], 40)).toBe('Start work')
    expect(start([PLANS_AGAIN, ASKED], 40)).toBeUndefined()
    const record = planning([ASKED, SAID], { provider: 'opencode' })
    record.control = foldWindow([], null, carryForward(record.control, []))
    record.window.hasOlder = true
    expect(startWordsFor(record)).toBeNull()
    applyEvent(record.control, DONE, 2_000, 9)
    expect(startWordsFor(record)?.label).toBe('Start work')
  })

  it('leaves a provider that records its plans to its plan', () => {
    expect(startWordsFor(planning([ASKED, SAID, DONE]))).toBeNull()
    expect(startWordsFor(planning([ASKED, SAID, PLAN, DONE]))?.label).toBe(
      'Start work on this plan',
    )
  })
})
