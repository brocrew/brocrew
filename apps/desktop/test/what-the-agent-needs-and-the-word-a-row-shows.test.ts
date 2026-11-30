import type { ConversationWait } from '../src/shared/task-contracts'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import {
  activityLine,
  BEINGS,
  DOING_WORD,
  DOINGS,
  needingFor,
  NEEDING_GLYPH,
  NEEDING_WORD,
  NEEDINGS,
  plateWord,
  sessionDoing,
  sessionFacets,
  standingOf,
  standingWord,
  STANDINGS,
  STANDING_LABEL,
  STANDING_TONE,
  subAgentFacets,
  type Being,
  type Doing,
  type Needing,
  type SessionFacetInput,
} from '../src/renderer/src/lib/agent-state'
import { CONVERSATION_WAITS } from '../src/shared/task-wait-vocabulary'
import { pendingKind, sessionPanel } from '../src/renderer/src/lib/session-panel'
import {
  applyEvent,
  createTranscript,
  markRequestFailed,
  type TranscriptState,
} from '../src/renderer/src/lib/transcript'
import { FACET_AXES, base } from './helpers/agent-state-fixture'

/**
 * What the agent needs from you, and the one word a row shows for it. Split from
 * `agent-state.test.ts` with every test name unchanged.
 */

describe('what the agent NEEDS from you', () => {
  it('permission outranks question outranks plan', () => {
    const at = (over: Partial<Parameters<typeof needingFor>[0]> = {}) =>
      needingFor({ permissions: 0, questions: 0, planNeedsGoAhead: false, ...over })
    expect(at({ permissions: 1, questions: 1, planNeedsGoAhead: true })).toBe('permission')
    expect(at({ questions: 1, planNeedsGoAhead: true })).toBe('question')
    expect(at({ planNeedsGoAhead: true })).toBe('plan')
    expect(at()).toBeUndefined()
  })

  it('a zero count is not a badge — the falsy-zero trap, pinned', () => {
    expect(needingFor({ permissions: 0, questions: 0, planNeedsGoAhead: false })).toBeUndefined()
    expect(needingFor({ permissions: 2, questions: 0, planNeedsGoAhead: false })).toBe('permission')
  })
})

describe('a sub-agent, from its card (082 adoption)', () => {
  it('running says what it is on', () => {
    expect(subAgentFacets({ running: true, lastTool: 'Bash' })).toEqual({
      doing: 'tool',
      being: 'live',
    })
    expect(subAgentFacets({ running: true })).toEqual({ doing: 'working', being: 'live' })
  })

  it('a reported ending is drawn; failed is the only red one', () => {
    expect(subAgentFacets({ running: false, outcome: 'completed' }).being).toBe('ended')
    expect(subAgentFacets({ running: false, outcome: 'interrupted' }).being).toBe('ended')
    expect(subAgentFacets({ running: false, outcome: 'failed' }).being).toBe('errored')
  })

  it('⚠️ an unreported ending is FACELESS and has no underline — "we were not told" ≠ "it finished"', () => {
    const facets = subAgentFacets({ running: false })
    expect(facets.doing).toBe('unknown')
    expect(facets.being).toBeUndefined()
    // Which is a different drawing from every ending we WERE told about — the positive pairing, or
    // this passes over a function that returns an empty object for everything.
    expect(subAgentFacets({ running: false, outcome: 'completed' }).doing).toBe('idle')
    expect(subAgentFacets({ running: false, outcome: 'completed' }).being).toBeDefined()
  })
})

/* ---------------------------------------------------------------------------
   The cheap projection the rail uses
   --------------------------------------------------------------------------- */

function feed(state: TranscriptState, ...events: TranscriptEvent[]): TranscriptState {
  for (const event of events) applyEvent(state, event)
  return state
}

function withPermission(): TranscriptState {
  return feed(createTranscript(), {
    type: 'permission_request',
    id: 'req_1',
    kind: 'command',
    action: 'Bash',
    detail: 'ls -la',
    scope: {
      cwd: '/tmp/scratch',
      paths: [],
      networkHosts: [],
      persistence: 'once',
      amendments: [],
      availableDecisions: ['allow', 'deny'],
      underDisclosed: false,
    },
  })
}

describe('pendingKind agrees with the panel it short-circuits (082)', () => {
  it('names a waiting permission, and the panel counts the same one', () => {
    const state = withPermission()
    expect(sessionPanel(state).waiting).toBe(1)
    expect(pendingKind(state)).toBe('permission')
  })

  it('is null exactly when the panel counts nothing', () => {
    const empty = createTranscript()
    expect(sessionPanel(empty).waiting).toBe(0)
    expect(pendingKind(empty)).toBeNull()
  })

  it('names a waiting QUESTION too — the branch that had no test at all', () => {
    // Found in review: all three original tests used permissions, so `if (item.kind === 'userInput')
    // return 'question'` could have been deleted and every one of them stayed green.
    const state = feed(createTranscript(), {
      type: 'user_input_request',
      id: 'ask_1',
      prompt: 'Which database should the importer read?',
      questions: [
        {
          id: 'q1',
          prompt: 'Which database?',
          options: [{ label: 'primary' }, { label: 'replica' }],
        },
      ],
    })
    expect(sessionPanel(state).waiting).toBe(1)
    expect(sessionPanel(state).questions).toHaveLength(1)
    expect(pendingKind(state)).toBe('question')
  })

  it('⚠️ and with BOTH open it names the one the panel would — priority, not position', () => {
    // THE BUG THIS TEST EXISTS FOR. `pendingKind` scanned backwards and returned the first hit,
    // which is the LAST card in transcript order. With an older permission and a newer question,
    // the rail drew a `?` while the top bar drew a lock — about the same session, in the same
    // window. Two answers to one question. Found in review.
    const state = withPermission()
    feed(state, {
      type: 'user_input_request',
      id: 'ask_1',
      prompt: 'Which database?',
      questions: [
        {
          id: 'q1',
          prompt: 'Which database?',
          options: [{ label: 'primary' }, { label: 'replica' }],
        },
      ],
    })
    const panel = sessionPanel(state)
    expect(panel.permissions).toHaveLength(1)
    expect(panel.questions).toHaveLength(1)
    const viaPanel = needingFor({
      permissions: panel.permissions.length,
      questions: panel.questions.length,
      planNeedsGoAhead: false,
    })
    const viaRail = pendingKind(state)
    expect(viaPanel).toBe('permission')
    expect(viaRail).toBe('permission')
    expect(viaRail).toBe(viaPanel)
  })

  it('and an answered card leaves both — one predicate, read twice', () => {
    const state = withPermission()
    feed(state, { type: 'user_decision', requestId: 'req_1', outcome: 'allow' })
    expect(sessionPanel(state).waiting).toBe(0)
    expect(pendingKind(state)).toBeNull()
  })
})

/* ---------------------------------------------------------------------------
   099 — the precedence, and the coarse word that has to agree with it
   --------------------------------------------------------------------------- */

/**
 * **`status` frames, `activity` refines** (099).
 *
 * ⚠️ This is the third time one class of defect has been fixed in this slice, so the tests are
 * written about the CLASS rather than about the instance: what is asserted is that a fact with no
 * ending can never outrank one that has an ending, in either direction.
 */
describe('a stale activity cannot make an idle session look busy (099)', () => {
  it('⚠️ the measured state — a phase published after the turn closed', () => {
    // Plant a completed turn, then host `idle`, then a background sub-agent’s
    // `{phase:'waiting'}` twelve seconds later. No running turn remains to clear that phase
    // and no later turn follows.
    const stale: SessionFacetInput = { ...base, status: 'idle', activity: { phase: 'waiting' } }
    expect(sessionDoing(stale)).toBe('idle')
    expect(activityLine(stale)).toBeNull()

    // …and the pairing, which is what stops the two lines above from being satisfied by a function
    // that answers `idle` to everything: the identical activity on a running turn still refines it.
    const live: SessionFacetInput = { ...base, status: 'working', activity: { phase: 'waiting' } }
    expect(sessionDoing(live)).toBe('working')
    expect(activityLine(live)).toMatchObject({ word: 'waiting', tone: 'waiting' })
  })

  it('every phase refines a running turn and none of them promotes an idle one', () => {
    /** The DOING each phase means, written out here rather than imported from the map under test. */
    const REFINEMENT = {
      thinking: 'thinking',
      tool: 'tool',
      compacting: 'compacting',
      waiting: 'working',
    } as const
    for (const phase of ['thinking', 'tool', 'waiting', 'compacting'] as const) {
      // Refines: the plate says WHICH kind of busy, and says the same thing on both busy statuses.
      expect(sessionDoing({ ...base, status: 'working', activity: { phase } }), phase).toBe(
        REFINEMENT[phase],
      )
      expect(
        sessionDoing({ ...base, status: 'waiting_permission', activity: { phase } }),
        phase,
      ).toBe(REFINEMENT[phase])
      // Never promotes: the host says no turn is being driven, so nothing is.
      expect(sessionDoing({ ...base, status: 'idle', activity: { phase } }), phase).toBe('idle')
      // …and with no word from the host at all, we do not know — 081's ring, not a face.
      expect(sessionDoing({ ...base, status: null, activity: { phase } }), phase).toBe('unknown')
    }
  })

  it('⚠️ streaming still outranks the host, which is 042 direction and the person saw it too', () => {
    // Between 19:35:50 and 19:36:07 his model streamed a whole message with the turn already
    // closed. `idle` was the host's honest answer to "am I driving a turn" and the wrong answer to
    // "is anything happening". The delta arriving is the freshest fact there is.
    expect(sessionDoing({ ...base, status: 'idle', streaming: true })).toBe('replying')
    expect(sessionDoing({ ...base, status: null, streaming: true })).toBe('replying')
    // …and once the message lands, `closeStreaming` drops the flag and the session reads idle again.
    expect(sessionDoing({ ...base, status: 'idle', streaming: false })).toBe('idle')
  })

  it('a new turn inherits no phase from the last one', () => {
    const state = createTranscript()
    feed(state, { type: 'status', state: 'working' })
    feed(state, { type: 'activity', phase: 'tool', detail: 'Bash' })
    // ⚠️ **The `turn` event clears it, asserted HERE for the first time.** Until 099 the only thing
    // holding this was `ui-live-smoke`'s "the activity pill outlived the turn" — and the precedence
    // fix above now suppresses that pill on an idle session whatever the field says, so a fold that
    // stopped clearing would have gone from caught to invisible. Named in the response as coverage
    // this change moved rather than coverage it added.
    feed(state, { type: 'turn', state: 'completed' })
    expect(state.activity).toBeNull()

    // The event that arrives with no turn open, which nothing clears — 32% of them.
    feed(state, { type: 'activity', phase: 'tool', detail: 'Bash' })
    expect(state.activity).toEqual({ phase: 'tool', detail: 'Bash' })
    // The next turn starts clean, so the previous turn's tool name cannot be drawn against it.
    feed(state, { type: 'user_turn', text: 'next' })
    expect(state.activity).toBeNull()
  })
})

/**
 * The coarse word the top bar and the rail row show — a PROJECTION of the facets, never a second
 * reading of the session (099).
 */
describe('the one-word answer, and that it cannot contradict the plate (099)', () => {
  it('every facet combination produces a word in the vocabulary', () => {
    const seen = new Set<string>()
    for (const doing of [...DOINGS, undefined] as (Doing | undefined)[])
      for (const being of [...BEINGS, undefined] as (Being | undefined)[])
        for (const needing of [...NEEDINGS, undefined] as (Needing | undefined)[])
          // ⛔ **The FOURTH facet joins the sweep** (250). A census that swept three of four would
          // have gone on passing over `background` for ever, which is `193`'s vacuity: the count
          // below is the only thing that noticed, and it noticed because the sweep was widened
          // rather than because the assertion was.
          for (const detached of [true, false])
            // ⛔ **And the FIFTH** (258), for the reason the fourth joined: a census that swept four
            // of five would pass over `scheduled` for ever, and the count below is the only thing
            // that would notice.
            for (const scheduled of [true, false])
              // ⛔ **And the SIXTH** (636), for the reason the fourth and fifth joined — and this
              // time the count below is what CAUGHT it: the sweep was widened in the same edit
              // that added `elsewhere`, and had it not been, nine of ten would have gone on
              // passing for ever. ⚑ **`CONVERSATION_WAITS` and not a literal list**: the roster is
              // derived from `TASK_STATES`' own `waiting-on-` prefix (`609`), so a new wait a
              // conversation can be in joins this census without anybody remembering to add it —
              // `a-loop-over-a-literal-variant-list-is-not-exhaustive`.
              for (const waiting of [...CONVERSATION_WAITS, undefined] as (
                ConversationWait | undefined
              )[])
                // ⛔ **And the SEVENTH** (D-006), from this file's registry — the count below
                // caught it again: `stalled` and `answered` are reached only through it.
                for (const work of FACET_AXES.work)
                  // ⛔ **And the EIGHTH** (F036) — `owes` is reached only through it.
                  for (const owes of FACET_AXES.owes) {
                    const facets = {
                      doing,
                      being,
                      needing,
                      detached,
                      scheduled,
                      waiting,
                      work,
                      ...(owes ? { owes } : {}),
                    }
                    const standing = standingOf(facets)
                    expect(
                      STANDINGS,
                      `${doing}/${being}/${needing}/${detached}/${scheduled}/${waiting}/${work?.state}/${owes?.[0]}`,
                    ).toContain(standing)
                    expect(STANDING_LABEL[standing]).toBeTruthy()
                    expect(STANDING_TONE).toHaveProperty(standing)
                    expect(standingWord(facets)).toBeTruthy()
                    seen.add(standing)
                  }
    // Non-vacuity: the sweep exercised the whole vocabulary rather than collapsing to one answer.
    expect(seen.size).toBe(STANDINGS.length)
  })

  it('⚠️ agrees with the plate about busy-ness, over every input the app can hold', () => {
    // The property the four surfaces are held to, asserted here on the pure functions so that a
    // failure says WHICH rule broke rather than which component did.
    //
    // ⚠️ **`needing` is an axis of this sweep because review found it was not.** The first version
    // spread `...base` — which has none — over every cell, so `standingOf` never once returned
    // `waiting`, and the `|| standing === 'waiting'` in the oracle below was a branch the sweep
    // could not reach. A property test that cannot produce one of the three answers it is checking
    // is a property test over two of them, and the missing one is the one a blocked user sees.
    let busy = 0
    let quiet = 0
    let blocked = 0
    for (const status of [
      'idle',
      'working',
      'waiting_permission',
      'ended',
      'errored',
      null,
    ] as const)
      for (const phase of ['thinking', 'tool', 'waiting', 'compacting', undefined] as const)
        for (const streaming of [true, false])
          // ⚑ **D-017b · the axis that was `ended`** — a fold that ended is `recorded` now.
          for (const recordPhase of ['open', 'recorded'] as const)
            for (const needing of [...NEEDINGS, undefined] as (Needing | undefined)[]) {
              const input: SessionFacetInput = {
                ...base,
                phase: recordPhase,
                status,
                activity: phase ? { phase } : null,
                streaming,
                ...(needing ? { needing } : {}),
              }
              const facets = sessionFacets(input)
              const standing = standingOf(facets)
              const where = `${status}/${phase}/${streaming}/${recordPhase}/${needing}`
              // The plate's own bit, written out here rather than taken from `standingOf` — the
              // same oracle `status-agreement.dom.test.ts` reads off the DOM attributes, in the
              // same order (the blocking badge, then the face). ⚑ **D-017b · no `over` first**: no
              // standing says whether anything stopped, so a stopped plate reads by its facets.
              // ⛔ **The oracle keeps its OWN copy on purpose** — asking `summonsAttention` here
              // would be asking the function under test. ⚑ `446` widened it by hand, which is the
              // cost of a second derivation and is the reason the two PRODUCT copies were merged.
              const blocking = needing === 'permission' || needing === 'question'
              const plateBusy = blocking || (facets.doing !== 'idle' && facets.doing !== 'unknown')
              const wordBusy = standing === 'working' || standing === 'waiting'
              expect(wordBusy, where).toBe(plateBusy)
              if (standing === 'waiting') blocked++
              if (wordBusy) busy++
              else quiet++
            }
    expect(busy, 'the sweep never found a busy session').toBeGreaterThan(0)
    expect(quiet, 'the sweep never found a quiet session').toBeGreaterThan(0)
    // The third answer, and the one the first version of this test could not reach at all.
    expect(blocked, 'the sweep never found a session blocked on the user').toBeGreaterThan(0)
  })

  it('⚑ D-017b · a stopped conversation with a card still on it reads by the one state', () => {
    // ⛔ **The ending word is gone** (`05` rule 5): a stop ends nothing, and a message sent to it
    // continues it, so its card is still one a person owes. The word is the one state's —
    // *needs you* — whichever channel said it stopped.
    const stoppedWith = (needing: Needing, over: Partial<SessionFacetInput>) =>
      standingOf(sessionFacets({ ...base, needing, ...over }))
    expect(stoppedWith('permission', { status: 'ended' })).toBe('waiting')
    expect(stoppedWith('question', { status: 'errored' })).toBe('waiting')
    expect(stoppedWith('permission', { phase: 'recorded' })).toBe('waiting')
    // Paired with the same stop and NO card, so the three above are the card and not a function
    // that says `waiting` of every stopped conversation.
    expect(standingOf(sessionFacets({ ...base, status: 'ended' }))).toBe('idle')
    expect(standingOf(sessionFacets({ ...base, phase: 'recorded' }))).toBe('idle')
    // …and no standing names the stop at all.
    expect(STANDINGS).not.toContain('ended')
    expect(STANDINGS).not.toContain('errored')
  })

  it('a plan go-ahead is not a block, so it does not make the bar say "waiting on you"', () => {
    // It can be pressed whenever and freezes nothing (063), which is why `needingFor` ranks it last
    // and why the word ignores it.
    expect(standingOf({ doing: 'idle', being: 'live', needing: 'plan' })).toBe('idle')
    // …and the badge is still drawn, which is the difference between "not urgent" and "not shown".
    expect(sessionFacets({ ...base, status: 'idle', needing: 'plan' }).needing).toBe('plan')
  })
})

/**
 * The count the rail reads, and the one thing that can go wrong with derived state (099).
 *
 * ⚠️ **`TranscriptState.pending` duplicates what `sessionPanel` computes, and duplicated facts
 * drift.** It exists because the rail must answer "is anything waiting on me" for every open
 * conversation on every render, and scanning the transcript there makes the whole rail re-render on
 * every streaming delta — the cost that made the rail gate its scan on the status column in the
 * first place, which is what made its answer a second derivation. The field removes the trade; this
 * describes the only way it can betray us, and holds it shut.
 */
describe('203 · the word a row shows names what it is waiting for (195 H3)', () => {
  it('⛔ a permission and a question stop reading the same', () => {
    // The defect, in one line: both fold to the standing `waiting`, and the sentences that tell
    // them apart lived only in `accessibleName`.
    expect(standingOf({ doing: 'tool', being: 'live', needing: 'permission' })).toBe('waiting')
    expect(standingOf({ doing: 'tool', being: 'live', needing: 'question' })).toBe('waiting')
    // ⚑ **UI-008** — in the one state's word, *needs you*, naming which.
    expect(standingWord({ doing: 'tool', being: 'live', needing: 'permission' })).toBe(
      'needs you: permission',
    )
    expect(standingWord({ doing: 'tool', being: 'live', needing: 'question' })).toBe(
      'needs you: question',
    )
  })

  it('🔴 UI-004 · the word under a plate says *active* for a running turn with nothing finer — and keeps its finer words', () => {
    expect(plateWord({ doing: 'working', being: 'live' })).toBe('active')
    expect(plateWord({ doing: 'working', being: 'live' })).toBe(
      standingWord({ doing: 'working', being: 'live' }),
    )
    // ⛔ The pairs: a finer DOING keeps this card's own register, and a person's wait says the one
    // state's *needs you* over any DOING (UI-008, F051), as the rail row says it.
    for (const doing of ['thinking', 'tool', 'replying', 'compacting'] as const)
      expect(plateWord({ doing, being: 'live' }), doing).toBe(DOING_WORD[doing])
    expect(plateWord({ doing: 'working', being: 'live', needing: 'permission' })).toBe(
      standingWord({ doing: 'working', being: 'live', needing: 'permission' }),
    )
    expect(plateWord({ doing: 'idle', being: 'live' })).toBe(DOING_WORD.idle)
  })

  it('⚑ …and every other row keeps the word it had — this widens THREE answers, not eight', () => {
    // Across the entire sweep, the only allowed differences from `standingOf` are `waiting`,
    // `background`, and `working`; the last uses the shared state word “active”. This pairing
    // prevents a second state vocabulary.
    //
    // ⛔ **`detached` was missing from this sweep and the omission was found by the adversarial pass
    // over 250's own diff.** Three sibling sweeps in this file were widened to `× 2` in that diff and
    // this one — the ONLY one that exercises `standingWord`'s branching over the whole state space —
    // was not, while the `else` branch below asserted an invariant the new branch violates. It would
    // have gone on passing over `standingWord`'s new answer for ever, which is `193` exactly.
    let widened = 0
    let running = 0
    let active = 0
    for (const doing of [...DOINGS, undefined] as (Doing | undefined)[])
      for (const being of [...BEINGS, undefined] as (Being | undefined)[])
        for (const needing of [...NEEDINGS, undefined] as (Needing | undefined)[])
          for (const detached of [true, undefined]) {
            const facets = { doing, being, needing, ...(detached ? { detached } : {}) }
            const standing = standingOf(facets)
            const word = standingWord(facets)
            const where = `${doing}/${being}/${needing}/${detached}`
            if (standing === 'waiting') {
              widened += 1
              expect(word, where).toBe(`needs you: ${needing}`)
              expect(NEEDING_WORD[needing as Needing]).toContain(needing as string)
            } else if (standing === 'background') {
              running += 1
              // ⚑ **F023 · the PM's phrase** — with no details handed in, the stem alone. The ENUM
              // stays `background` because `data-standing` is a selector; the WORD is what a person
              // reads.
              expect(word, where).toBe('running in the background')
            } else if (standing === 'working') {
              active += 1
              expect(word, where).toBe('active')
            } else {
              expect(word, where).toBe(standing)
            }
          }
    // Non-vacuity: the sweep really produced BOTH cases the function is about.
    expect(widened, 'no cell ever answered `waiting`').toBeGreaterThan(0)
    expect(running, 'no cell ever answered `background`').toBeGreaterThan(0)
    expect(active, 'no cell ever answered `working`').toBeGreaterThan(0)
  })

  it('⚠️ a plan go-ahead is NOT waiting, so the row keeps its doing word and its green badge', () => {
    // The design's own ruling, pinned here because the obvious version of 195 H3 would have counted
    // every `needing` and put a number on the rail its rows disagree with.
    const planning = { doing: 'idle' as const, being: 'live' as const, needing: 'plan' as const }
    expect(standingOf(planning)).not.toBe('waiting')
    expect(standingWord(planning)).toBe(standingOf(planning))
    // …and the badge is still drawn, which is where "a plan is waiting on you" is said.
    expect(NEEDING_GLYPH.plan).toBe('#i-check')
  })
})

describe('the pending count cannot drift from the panel that scans for it (099)', () => {
  const PERMISSION = (id: string): TranscriptEvent =>
    ({
      type: 'permission_request',
      id,
      kind: 'command',
      action: 'Bash',
      detail: 'ls -la',
      scope: {
        cwd: '/tmp/scratch',
        paths: [],
        networkHosts: [],
        persistence: 'once',
        amendments: [],
        availableDecisions: ['allow', 'deny'],
        underDisclosed: false,
      },
    }) as TranscriptEvent

  const QUESTION = (id: string): TranscriptEvent =>
    ({
      type: 'user_input_request',
      id,
      prompt: 'Which database should the importer read?',
      questions: [
        {
          id: 'q1',
          prompt: 'Which database?',
          options: [{ label: 'primary' }, { label: 'replica' }],
        },
      ],
    }) as TranscriptEvent

  /** Every way a card is opened and every way one is settled, in sequences. */
  const SEQUENCES: { name: string; events: TranscriptEvent[] }[] = [
    { name: 'nothing', events: [] },
    { name: 'one permission', events: [PERMISSION('req_1')] },
    {
      name: 'permission answered',
      events: [
        PERMISSION('req_1'),
        { type: 'user_decision', requestId: 'req_1', outcome: 'allow' } as TranscriptEvent,
      ],
    },
    {
      name: 'permission withdrawn by the provider',
      events: [PERMISSION('req_1'), { type: 'request_resolved', id: 'req_1' } as TranscriptEvent],
    },
    { name: 'a question', events: [QUESTION('ask_1')] },
    {
      name: 'question answered',
      events: [
        QUESTION('ask_1'),
        { type: 'user_decision', requestId: 'ask_1', outcome: 'answered' } as TranscriptEvent,
      ],
    },
    { name: 'both open', events: [PERMISSION('req_1'), QUESTION('ask_1')] },
    {
      name: 'both open, one answered',
      events: [
        PERMISSION('req_1'),
        QUESTION('ask_1'),
        { type: 'user_decision', requestId: 'req_1', outcome: 'deny' } as TranscriptEvent,
      ],
    },
    {
      name: 'the turn ends under them',
      events: [
        PERMISSION('req_1'),
        QUESTION('ask_1'),
        { type: 'turn', state: 'interrupted' } as TranscriptEvent,
      ],
    },
    // ⚑ **T-002 · D-001's two paths**: a card spared by a turn that ended under a wait the host
    // still held, and the let-go that settles it once nothing holds it.
    {
      name: 'the turn ends while the host still holds them',
      events: [
        PERMISSION('req_1'),
        QUESTION('ask_1'),
        { type: 'status', state: 'waiting_permission' } as TranscriptEvent,
        { type: 'turn', state: 'completed' } as TranscriptEvent,
      ],
    },
    {
      name: 'the host lets go of them after their turn',
      events: [
        PERMISSION('req_1'),
        QUESTION('ask_1'),
        { type: 'status', state: 'waiting_permission' } as TranscriptEvent,
        { type: 'turn', state: 'completed' } as TranscriptEvent,
        { type: 'status', state: 'idle' } as TranscriptEvent,
      ],
    },
    {
      name: 'the session ends under them',
      events: [
        PERMISSION('req_1'),
        QUESTION('ask_1'),
        { type: 'status', state: 'ended' } as TranscriptEvent,
      ],
    },
    {
      name: 'a second permission after the first is answered',
      events: [
        PERMISSION('req_1'),
        { type: 'user_decision', requestId: 'req_1', outcome: 'allow' } as TranscriptEvent,
        PERMISSION('req_2'),
      ],
    },
  ]

  it('⚠️ equals the panel, over every open-and-settle path there is', () => {
    let sawWaiting = 0
    let sawSettled = 0
    for (const { name, events } of SEQUENCES) {
      const state = createTranscript()
      for (const event of events) applyEvent(state, event)
      const panel = sessionPanel(state)
      expect(state.pending.permissions, `${name} — permissions`).toBe(panel.permissions.length)
      expect(state.pending.questions, `${name} — questions`).toBe(panel.questions.length)
      // …and the same answer the rail actually renders, which is what the equality is FOR.
      expect(needingFor({ ...state.pending, planNeedsGoAhead: false }), `${name} — needing`).toBe(
        needingFor({
          permissions: panel.permissions.length,
          questions: panel.questions.length,
          planNeedsGoAhead: false,
        }),
      )
      if (state.pending.permissions + state.pending.questions > 0) sawWaiting++
      else sawSettled++
    }
    // ⚠️ **The pairing.** `0 === 0` is true for every sequence in a fold that never counted
    // anything, so the sweep has to have reached both sides — some sequences leaving cards open and
    // some leaving none.
    expect(sawWaiting, 'no sequence ever left a card waiting').toBeGreaterThan(0)
    expect(sawSettled, 'no sequence ever settled everything').toBeGreaterThan(0)
  })

  it('the host refusing a response settles the card and the count with it', () => {
    // `markRequestFailed` is called from `session-store`, outside `applyEvent` — the one settle path
    // that does not arrive as an event, and therefore the one most easily missed.
    const state = createTranscript()
    applyEvent(state, PERMISSION('req_1'))
    expect(state.pending.permissions).toBe(1)
    markRequestFailed(state, 'req_1', 'the host refused this response')
    expect(state.pending.permissions).toBe(0)
    expect(sessionPanel(state).permissions).toHaveLength(0)
  })
})
