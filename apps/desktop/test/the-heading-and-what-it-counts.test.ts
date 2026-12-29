import { describe, expect, it } from 'vitest'
import { NEEDINGS, summonsAttention, type Needing } from '../src/renderer/src/lib/agent-state'
import { sessionPanel } from '../src/renderer/src/lib/session-panel'
import {
  applyEvent,
  createTranscript,
  type TranscriptState,
} from '../src/renderer/src/lib/transcript'
import type { RuntimeEvent } from '../src/shared/runtime-ipc'

/**
 * # What the panel counts as waiting
 *
 * An agent once ended its turn with *Waiting on you* and three questions in prose, and the panel
 * beside it said that nothing was waiting. The panel counts cards, and only those a person has to
 * answer: a question in prose has none, and a checklist or a plan's go-ahead blocks nothing.
 *
 * What is counted is read from the fold, by building one card per {@link NEEDINGS} member, and
 * compared with the predicate the rest of the window asks. `plan` is the member that must fall out.
 */

/** One card of each NEEDING, or the nearest thing the transcript fold can be handed. */
const A_CARD_OF_EACH_NEEDING: Readonly<Record<Needing, RuntimeEvent>> = {
  permission: {
    type: 'permission_request',
    id: 'req_perm',
    kind: 'command',
    action: 'Bash',
    detail: 'rm -rf /tmp/build',
    scope: {
      paths: [],
      networkHosts: [],
      persistence: 'once',
      amendments: [],
      availableDecisions: ['allow', 'deny'],
      underDisclosed: false,
    },
  } as RuntimeEvent,
  question: {
    type: 'user_input_request',
    id: 'req_ask',
    prompt: 'Which colour?',
    questions: [{ id: 'q1', prompt: 'Pick a colour', options: [{ label: 'Red' }] }],
  } as RuntimeEvent,
  /**
   * ⛔ **The closest a plan go-ahead can come to this fold, and the gap is the point.** A `plan`
   * NEEDING is raised from `SessionRecord.meta.planNeedsGoAhead`, which `sessionPanel` is never
   * handed — it is a pure function of {@link TranscriptState}. ⚑ What the transcript DOES carry is
   * the checklist, and it reaches `todo` rather than `waiting`, which is `standingOf`'s own line:
   * *"a go-ahead blocks nothing and can be pressed whenever"*.
   */
  plan: {
    type: 'plan_update',
    steps: [
      { text: 'read', status: 'done' },
      { text: 'write', status: 'active' },
    ],
  } as RuntimeEvent,
}

function transcriptWith(...events: readonly RuntimeEvent[]): TranscriptState {
  const state = createTranscript()
  for (const event of events) applyEvent(state, event, 1_000)
  return state
}

/**
 * 🔴 **What the fold COUNTS, measured one card at a time.** Nothing here reads
 * {@link summonsAttention} — a member is in this list because a card of its
 * kind moved `waiting`, and for no other reason.
 */
const COUNTED: Needing[] = NEEDINGS.filter(
  (needing) => sessionPanel(transcriptWith(A_CARD_OF_EACH_NEEDING[needing])).waiting === 1,
)

describe('§1 · what the column counts, derived from the fold and not from a list', () => {
  it('🔴 a card of a counted kind moves `waiting`, and the checklist is the member that does not', () => {
    // ⚑ **The vacuity floor first** — a sweep that counted nothing would satisfy every equality
    // below and measure none of them.
    expect(COUNTED.length).toBeGreaterThan(0)
    // ⛔ **And it is not simply everything**: one NEEDING has to fall out, or the sweep is admitting
    // by default.
    expect(COUNTED).not.toEqual([...NEEDINGS])
    expect(COUNTED).not.toContain('plan')

    // ⚠️ The paired positive for that negative: a plan really did land, it is really open, and the
    // panel really did see it — as a CHECKLIST, which is a thing happening rather than a wait.
    const withPlan = sessionPanel(transcriptWith(A_CARD_OF_EACH_NEEDING.plan))
    expect(withPlan.todo).not.toBeNull()
    expect(withPlan.waiting).toBe(0)
  })

  it('⚑ …and the predicate the rest of the app asks agrees with the fold, in a second voice', () => {
    // ⛔ **Two derivations of one set through two code paths**: `summonsAttention` is what
    // `standingOf` asks for the pill and the rail word, and the `if`-chain inside `sessionPanel` is
    // what fills the lists. ⚠️ `446` widened both and had to find four places by hand; this
    // is the assertion that would have named the fourth.
    expect(NEEDINGS.filter(summonsAttention).sort()).toEqual([...COUNTED].sort())
  })
})

describe('§2 · the screen EXT-010 §3.1 was taken from', () => {
  /** The turn as it was seen: the agent asked in its own words and called nothing. */
  const ASKED_IN_PROSE: readonly RuntimeEvent[] = [
    // ⛔ Through `unknown`: `user_turn` is an event THIS APP authors, so a direct cast is the
    // mistake `tsc` names.
    { type: 'user_turn', text: 'plan the importer' } as unknown as RuntimeEvent,
    {
      type: 'assistant_message',
      text: 'Waiting on you.\n\n1. Which database?\n2. Which window?\n3. Who owns the run?',
    } as RuntimeEvent,
    { type: 'turn', state: 'completed' } as RuntimeEvent,
  ]

  it('🔴 three questions in prose move nothing', () => {
    const state = transcriptWith(...ASKED_IN_PROSE)
    // ⚑ **The fixture really did land** — the words are in the transcript this fold walked, so the
    // zero below is a reading of that state and not of an empty one.
    expect(JSON.stringify(state.items)).toContain('Waiting on you')

    const panel = sessionPanel(state)
    expect(panel.waiting).toBe(0)
  })

  it('⚑ …and the same conversation with a real card counts it — the paired positive', () => {
    const panel = sessionPanel(transcriptWith(...ASKED_IN_PROSE, A_CARD_OF_EACH_NEEDING.question))
    expect(panel.waiting).toBe(1)
  })
})
