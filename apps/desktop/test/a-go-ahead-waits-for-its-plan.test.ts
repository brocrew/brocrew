import { beforeEach, describe, expect, it } from 'vitest'
import { holdProviderNames } from '../src/renderer/src/lib/held-provider-names'
import { recordFacets } from '../src/renderer/src/lib/agent-state'
import { planAwaitsAGoAhead } from '../src/renderer/src/lib/plan-mode'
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
    // A provider that records no finished plan.
    expect(planAwaitsAGoAhead(planning([ASKED], { provider: 'opencode' }))).toBe(true)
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
