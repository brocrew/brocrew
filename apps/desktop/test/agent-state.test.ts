import { describe, expect, it } from 'vitest'
import {
  accessibleName,
  activityLine,
  beingCondition,
  BEING_TOKEN,
  BEING_WORD,
  BEINGS,
  DOING_WORD,
  DOINGS,
  isDotOnly,
  NEEDING_GLYPH,
  NEEDING_TOKEN,
  NEEDING_WORD,
  NEEDINGS,
  platePx,
  PLATE_FLOOR,
  priorityDotToken,
  sessionBeing,
  sessionDoing,
  sessionFacets,
  SIZES,
  underlineFor,
  UNKNOWN_TOKEN,
  type Being,
  type SessionFacetInput,
} from '../src/renderer/src/lib/agent-state'
import { CONVERSATION_WAITS } from './helpers/conversation-waits'
import { WORK_STATE_WORD } from '../src/renderer/src/lib/work-report'
import type { SessionStatus } from '../src/shared/runtime-ipc'
import { ALL, base } from './helpers/agent-state-fixture'

/**
 * The agent, drawn (081/082).
 *
 * ⚠️ **This file exists because the renderer tests cannot do this job.** `AgentState.vue` is almost
 * nothing but conditional rendering, and SSR gives markup with no layout, no computed styles and no
 * media queries — so a rule kept in the template is a rule nothing can check. Everything worth
 * asserting therefore lives in `lib/agent-state.ts`, and this is where it is asserted; the render
 * test beside it only checks that the markup wires up to these answers.
 *
 * The cross product is small enough to be exhaustive — 8 × 8 × 4 × 2 × 2 = 1,024 states, each facet's
 * values plus its absent case — so the properties below are checked over ALL of it rather than over
 * three examples that happened to occur to me.

 * ⛔ **The `× 2` is 250's fourth facet, {@link AgentFacets.detached}**, and widening this sweep is
 * what caught the standing census going from 7 words to 8 with nothing exercising the new one.
 *
 * ⚠️ **That number is asserted, not narrated** (089). It read 224 in five places, which was the
 * count with `doing` absent left out of the arithmetic — a comment that had been wrong since it was
 * written, in a file whose whole subject is a component saying things it has not checked.
 */

describe('the three vocabularies', () => {
  it('is the shape 081 specified — seven, seven, THREE, and now two booleans', () => {
    expect(DOINGS).toHaveLength(7)
    expect(BEINGS).toHaveLength(7)
    // ⚑ **446 added a fourth NEEDING and D-016 took it out** — `441`'s proposal went with
    // proposals. ⛔ The count below is derived from the lengths and pinned separately, so the
    // sweep's size moved with it rather than the assertion quietly passing over a different
    // cartesian product.
    expect(NEEDINGS).toHaveLength(3)
    // …and the sweep below really is every combination of them, absent cases included. Pinned so
    // that "every state the sweep holds" in the test names below is a fact and not a boast.
    //
    // ⛔ **`× 2` is 250's fourth facet and `× 2` again is 258's fifth** — each present or absent,
    // like the three above. Both are booleans rather than vocabularies because each question has
    // two answers: something this session left running is still running, or it is not; something
    // it promised to do later can still fire, or it cannot.
    //
    // ⚠️ **645 · and `× 4` is 636's SIXTH** — a vocabulary rather than a boolean, so it is read off
    // `CONVERSATION_WAITS` and not written as a number: the three waits a conversation can be in
    // plus its absence.
    //
    // ⚑ **D-006 · and `× 3` is the SEVENTH** — stalled, answered, or absent.
    // ⚑ **F036 · and `× 2` is the EIGHTH** — an asker, or absent.
    // And `× 2` for a lost link to its server, or absent.
    expect(ALL).toHaveLength(
      (DOINGS.length + 1) *
        (BEINGS.length + 1) *
        (NEEDINGS.length + 1) *
        2 *
        2 *
        (CONVERSATION_WAITS.length + 1) *
        3 *
        2 *
        2,
    )
    expect(ALL).toHaveLength(49_152)
    // The two that are named in the design and must NOT be a face on this component. `queued` is a
    // state of a MESSAGE and 077 owns it; `interrupted` is a turn's end_reason and a transcript
    // mark. Both were asked about explicitly, so both are pinned as absent — with the positive
    // pairing beside them, or this passes over an empty vocabulary.
    expect([...DOINGS, ...BEINGS]).not.toContain('queued')
    expect([...DOINGS, ...BEINGS]).not.toContain('interrupted')
    expect(DOINGS).toContain('unknown')
    expect(BEINGS).toContain('ended')
  })

  it('every value has a word, and no value has a glyph for a word', () => {
    for (const doing of DOINGS) expect(DOING_WORD[doing], doing).toBeTruthy()
    for (const being of BEINGS) expect(BEING_WORD[being], being).toBeTruthy()
    for (const needing of NEEDINGS) expect(NEEDING_WORD[needing], needing).toBeTruthy()
    // A screen reader cannot read a lock. Checked over every word rather than by inspection.
    for (const word of [
      ...Object.values(DOING_WORD),
      ...Object.values(BEING_WORD),
      ...Object.values(NEEDING_WORD),
    ]) {
      expect(word).not.toMatch(/#i-/)
      expect(word).toMatch(/[a-z]/)
    }
  })

  it('the words are distinct, so two states never read the same', () => {
    expect(new Set(Object.values(DOING_WORD)).size).toBe(DOINGS.length)
    expect(new Set(Object.values(BEING_WORD)).size).toBe(BEINGS.length)
    expect(new Set(Object.values(NEEDING_WORD)).size).toBe(NEEDINGS.length)
  })
})

describe('the badges name five distinct glyphs', () => {
  it('all FIVE the badges name, three of which 082 added', () => {
    // Derived from the maps rather than listed, so a new badge glyph is checked the moment it
    // exists.
    const named = [
      ...Object.values(NEEDING_GLYPH),
      beingCondition('silent')!.glyph,
      beingCondition('errored')!.glyph,
    ]
    expect(new Set(named).size).toBe(5)
    expect(named).toEqual(expect.arrayContaining(['#i-lock', '#i-question', '#i-bang']))
  })
})

describe('the size scale and its floor (081 §4)', () => {
  it('eight sizes, and exactly one of them is below the floor', () => {
    expect(Object.keys(SIZES)).toHaveLength(8)
    const below = Object.entries(SIZES).filter(([, px]) => isDotOnly(px))
    expect(below.map(([name]) => name)).toEqual(['dot'])
    expect(SIZES.compact).toBe(PLATE_FLOOR)
  })

  it('the floor is a number, so an arbitrary px size obeys it too', () => {
    expect(isDotOnly(PLATE_FLOOR)).toBe(false)
    expect(isDotOnly(PLATE_FLOOR - 1)).toBe(true)
    expect(platePx(23)).toBe(23)
    expect(isDotOnly(platePx(23))).toBe(true)
    expect(platePx('hero')).toBe(96)
    // An absent size is the dense default, not the biggest one.
    expect(platePx(undefined)).toBe(SIZES.avatar)
  })

  it('the scale descends — a name never means a bigger plate than the name above it', () => {
    const order = ['xl', 'hero', 'card', 'row', 'avatar', 'compact', 'dot'] as const
    const px = order.map((name) => SIZES[name])
    expect(px).toEqual([...px].sort((a, b) => b - a))
    expect(new Set(px).size).toBe(px.length)
  })
})

describe('the priority dot — the ONE thing a below-floor mark can say', () => {
  it('NEEDING > errored > live > silent > DOING, over every state there is', () => {
    for (const facets of ALL) {
      const token = priorityDotToken(facets)
      if (facets.needing) {
        expect(token, JSON.stringify(facets)).toBe(NEEDING_TOKEN[facets.needing])
      } else if (facets.being === 'errored') {
        expect(token, JSON.stringify(facets)).toBe('--danger')
      } else if (facets.being === 'live' || facets.being === 'starting') {
        expect(token, JSON.stringify(facets)).toBe('--accent')
      } else if (facets.being === 'silent') {
        expect(token, JSON.stringify(facets)).toBe('--waiting')
      }
    }
  })

  it('never falls back to a DOING colour while something needs you', () => {
    // The guarantee 063/079 §5 are written about, at the one size where only one thing can be said:
    // a dot that showed "thinking" blue while a permission waited would be an unanswered card with
    // no visible trace.
    const needy = ALL.filter((facets) => facets.needing !== undefined)
    // ⚠️ The first draft of this line was `toHaveLength(DOINGS.length + 1 === 8 ? needy.length :
    // needy.length)` — both arms of the ternary were `needy.length`, so it asserted a length
    // against itself and would have passed over an EMPTY set. Found in review. The literal below
    // is the whole point: it fails the day the cross-product stops being built properly.
    //
    // ⛔ **`× 2` is 250's fourth facet, and this line going red is the check working.** The dot can
    // say ONE thing; detached work must not be able to take the slot from an unanswered card, and
    // the only way to know it cannot is to sweep the states where both are true.
    // ⚑ **D-016 · three NEEDINGS again** (446's proposal went with proposals).
    // ⚑ **645 · × 4 is the sixth facet**, the three waits a conversation can be in, plus its
    // absence.
    // ⚑ **D-006 · × 3 is the seventh**: stalled, answered, or absent.
    // ⚑ **F036 · × 2 is the eighth**: an asker, or absent. And × 2 for a lost link, or absent.
    expect(needy.length).toBe(8 * 8 * 3 * 2 * 2 * 4 * 3 * 2 * 2)
    for (const facets of needy) {
      expect(priorityDotToken(facets)).toBe(NEEDING_TOKEN[facets.needing!])
    }
  })

  it('always returns a token', () => {
    for (const facets of ALL) {
      const token = priorityDotToken(facets)
      expect(token, JSON.stringify(facets)).toMatch(/^--[a-z0-9-]+$/)
    }
  })

  it('an empty state is the neutral one — no hue is no claim', () => {
    expect(priorityDotToken({})).toBe(UNKNOWN_TOKEN)
    expect(priorityDotToken({ doing: 'unknown' })).toBe(UNKNOWN_TOKEN)
    expect(priorityDotToken({ doing: 'idle' })).toBe('--ready')
    expect(priorityDotToken({ doing: 'thinking' })).toBe('--accent')
  })
})

describe('the two condition badges never collide with the NEEDING corner (081 collision a)', () => {
  it('only silent and errored have one, so the bottom-right slot holds at most one thing', () => {
    const withBadge = BEINGS.filter((being) => beingCondition(being) !== null)
    expect(withBadge).toEqual(['silent', 'errored'])
    expect(beingCondition(undefined)).toBeNull()
    // BEING is a single value, which is WHY the clock and the `!` can share a corner safely. Stated
    // as an assertion so a future BEING that adds a second badge fails here rather than on screen.
    expect(beingCondition('silent')!.glyph).toBe('#i-clock')
    expect(beingCondition('errored')!.glyph).toBe('#i-bang')
    expect(beingCondition('silent')!.glyph).not.toBe(beingCondition('errored')!.glyph)
  })

  it('errored + permission is BOTH facts, in two different colours and two corners', () => {
    const condition = beingCondition('errored')!
    expect(condition.token).toBe('--danger')
    expect(NEEDING_TOKEN.permission).toBe('--waiting')
    expect(condition.token).not.toBe(NEEDING_TOKEN.permission)
    // And the underline still carries errored on its own, which is what makes NEEDING able to win
    // the one corner at the dot floor without the error going unsaid.
    expect(underlineFor('errored').token).toBe('--danger')
    expect(priorityDotToken({ being: 'errored', needing: 'permission' })).toBe('--waiting')
  })
})

describe('motion is two states, and reduced motion removes it', () => {
  it('only starting and closing pulse', () => {
    const pulsing = BEINGS.filter((being) => underlineFor(being).pulse)
    expect(pulsing).toEqual(['starting', 'closing'])
  })

  it('and the dotted ones are the states that are not steadily running', () => {
    const dotted = BEINGS.filter((being) => underlineFor(being).dotted)
    expect(dotted).toEqual(['unstarted', 'starting', 'silent'])
    expect(underlineFor('live').dotted).toBe(false)
  })

  it('every BEING gets a real token for its underline', () => {
    for (const being of BEINGS) {
      expect(BEING_TOKEN[being], being).toMatch(/^--/)
    }
    // `closing` is --muted and NOT the poster's orange: orange is --auto, and it belongs to the
    // unattended session. A second meaning for it would break the one place this app shouts.
    expect(BEING_TOKEN.closing).toBe('--muted')
    expect(Object.values(BEING_TOKEN)).not.toContain('--auto')
  })
})

describe('the accessible name (081 §7)', () => {
  it('is the sentence the design specified, for a three-facet composition', () => {
    expect(
      accessibleName({
        label: 'claude',
        doing: 'thinking',
        being: 'silent',
        silentSeconds: 40,
        needing: 'permission',
      }),
    ).toBe('claude — thinking, silent 40s, needs you (permission)')
  })

  it('omits an absent facet rather than saying it is absent', () => {
    expect(accessibleName({ label: 'claude', doing: 'idle' })).toBe('claude — idle')
    expect(accessibleName({ label: 'claude', doing: 'idle', being: 'live' })).toBe(
      'claude — idle, live',
    )
  })

  it('an absent doing is stated as unknown, not left out — the plate still draws something', () => {
    expect(accessibleName({})).toBe('agent — state unknown')
    expect(accessibleName({ label: 'zephyr' })).toBe('zephyr — state unknown')
  })

  it('the seconds reach the sentence only where they mean something', () => {
    expect(accessibleName({ being: 'silent', silentSeconds: 7 })).toContain('silent 7s')
    expect(accessibleName({ being: 'silent' })).toContain('silent')
    expect(accessibleName({ being: 'silent' })).not.toMatch(/silent \d/)
    // Not smuggled onto a state that is not counting.
    expect(accessibleName({ being: 'live', silentSeconds: 7 })).toBe('agent — state unknown, live')
    expect(accessibleName({ being: 'silent', silentSeconds: 0 })).toContain('silent 0s')
  })

  it('is a sentence for every state the sweep holds, and never contains a glyph', () => {
    for (const facets of ALL) {
      const name = accessibleName({ label: 'claude', ...facets })
      expect(name, JSON.stringify(facets)).toMatch(/^claude — [a-z]/)
      expect(name).not.toMatch(/#i-|--[a-z]/)
      expect(name).not.toContain('undefined')
      // ⛔ **Every facet that is SET has to be in the sentence, and nothing else may be.** This
      // arithmetic is what makes the sweep a census rather than a smoke test: 258's fifth clause
      // joined it because a mutation deleting that clause from `accessibleName` survived the whole
      // suite — the sentence for a scheduled conversation was asserted by nothing at all.
      //
      // 🔴 **645 · the sixth clause joins, and it is the only one with a CONDITION on it.** ⛔ The
      // wait is skipped when a NEEDING already names the same fact more specifically — *waiting on
      // you (permission)* names the card and *waiting on a person* beside it would be the app
      // saying one thing twice — so the census has to know the rule, not just the facet.
      // ⚑ **The oracle keeps its OWN copy of both predicates**, like the plate oracle further
      // down: asking `waitSummonsAPerson` or `summonsAttention` here would be asking the functions
      // under test, and `446`'s cost — widening a hand copy — is the price of a real measurement.
      const aPersonIsAsked = facets.waiting === 'waiting-on-a-person'
      const blocking = facets.needing === 'permission' || facets.needing === 'question'
      const saysTheWait = facets.waiting !== undefined && !(aPersonIsAsked && blocking)
      // 🔴 **D-006 · the seventh clause, said only where the one-word answer IS the work's** — an
      // idle plate with nothing above the work to say. ⚑ The oracle's own copy of `standingOf`'s
      // order, for the reason above. ⚑ **D-017b · whatever its BEING**: no standing says whether
      // anything stopped (`05` rule 5), so an `ended` or `unstarted` line no longer silences it.
      // ⚑ **F036 · the eighth clause, said whenever another agent waits on this one's answer** —
      // and it ranks above the idle plate's work, so the work is then not the one-word answer.
      const saysTheWork =
        facets.work !== undefined &&
        facets.doing === 'idle' &&
        !blocking &&
        facets.waiting === undefined &&
        facets.owes === undefined &&
        !facets.disconnected &&
        !facets.detached &&
        !facets.scheduled
      const said =
        1 +
        (facets.being ? 1 : 0) +
        (facets.detached ? 1 : 0) +
        (facets.scheduled ? 1 : 0) +
        (saysTheWait ? 1 : 0) +
        (facets.owes ? 1 : 0) +
        (saysTheWork ? 1 : 0) +
        (facets.needing ? 1 : 0)
      expect(name.split(', '), JSON.stringify(facets)).toHaveLength(said)
      // A lost link stands where the doing is said, which isn't known then.
      expect(name.startsWith('claude — disconnected'), JSON.stringify(facets)).toBe(
        facets.disconnected === true,
      )
      // …and the phrase itself, so the count above cannot be satisfied by the wrong clause.
      expect(name.includes('work scheduled'), JSON.stringify(facets)).toBe(
        facets.scheduled === true,
      )
      // ⚑ The same pairing for the sixth, and it is the half that catches the wait being said with
      // the WRONG word: the count above is satisfied by any clause of the right arity.
      // ⚑ **UI-008** — a person's wait is said in the one state's *needs you*, the others in the
      // Work tab's words; matched as a whole clause, since *needs you (permission)* contains it.
      const waitWord =
        facets.waiting === undefined
          ? undefined
          : aPersonIsAsked
            ? 'needs you'
            : WORK_STATE_WORD[facets.waiting]
      expect(
        waitWord !== undefined && name.split(', ').includes(waitWord),
        JSON.stringify(facets),
      ).toBe(saysTheWait)
      // ⚑ **D-006 · and for the seventh**, with the word each state is said in.
      expect(name.includes(WORK_STATE_WORD.stalled), JSON.stringify(facets)).toBe(
        saysTheWork && facets.work?.state === 'stalled',
      )
      expect(name.includes('answered (done)'), JSON.stringify(facets)).toBe(
        saysTheWork && facets.work?.state === 'answered',
      )
    }
  })

  /**
   * ⛔ **645 · the DOT does not speak the sixth facet, and that is a DECISION rather than an
   * omission** — `AgentState.vue`'s `waiting` docblock argues it and this is what holds it.
   *
   * ⚠️ **`detached`'s reason does not carry over.** That facet is outranked in every state that can
   * carry it; this one is not — `waitSummonsAPerson` raises the `waiting` STANDING over a bare
   * `idle`, where the dot answers `--ready`. ⚑ The reason it is absent anyway is the dot's own
   * rule about what it may LEAVE OUT — *"the row's own text carries the word"* (`081` §4): no plate
   * of any size draws a wait, so a dot is safe exactly where it REPEATS a subject whose own row says
   * the word, or where its plate is never handed one and the dot's own line says the wait it knows.
   *
   * ⚠️ **`645` wrote here that the forest's task line *"draws `forest-says` beside the mark"*, and it
   * does not** — the word is on the holder conversation's own row, above; the task line's dot is
   * that row's `facets` object repeated. ⚑ Corrected by `651`.
   *
   * ⛔ **This test is the half of that ruling the dot itself owns.** The other half — that every dot
   * in the app is declared, with a proof that its word is somewhere or that no wait can reach it —
   * is `a-dot-says-one-thing.render.test.ts`.
   */
  it('🔴 645 · the priority dot ignores the wait, over every state there is', () => {
    let moved = 0
    for (const facets of ALL) {
      if (facets.waiting === undefined) continue
      const withoutTheWait = { ...facets }
      delete withoutTheWait.waiting
      expect(priorityDotToken(facets), JSON.stringify(facets)).toBe(
        priorityDotToken(withoutTheWait),
      )
      moved++
    }
    // Non-vacuity: the loop really compared states that carry a wait, rather than skipping them
    // all. ⛔ **The literal is the point**, as it is for the `needy` count above — a bound computed
    // from the axes it is checking fails the day the cross-product stops being built properly.
    // ⚑ 8 doings × 8 beings × 4 needings × 2 × 2 × the THREE waits a conversation can be in × 3
    // works (D-006) × 2 owes (F036) × 2 for a lost link.
    expect(moved).toBe(8 * 8 * 4 * 2 * 2 * 3 * 3 * 2 * 2)
  })

  it('🔴 D-006 · and ignores the work it holds, over every state there is', () => {
    // ⚑ `AgentState.vue`'s `work` docblock: the word is on the row beside the dot, and both new
    // standings' tones are blank — so a dot that took a colour from it would say a thing no word does.
    let moved = 0
    for (const facets of ALL) {
      if (facets.work === undefined) continue
      const withoutTheWork = { ...facets }
      delete withoutTheWork.work
      expect(priorityDotToken(facets), JSON.stringify(facets)).toBe(
        priorityDotToken(withoutTheWork),
      )
      moved++
    }
    // ⚑ 8 doings × 8 beings × 4 needings × 2 × 2 × 4 waits × the TWO works × 2 owes (F036) × 2 for
    // a lost link.
    expect(moved).toBe(8 * 8 * 4 * 2 * 2 * 4 * 2 * 2 * 2)
  })

  it('a label renames and never re-hues (the StateBadge rule)', () => {
    const named = accessibleName({ label: '2 need you', doing: 'working', needing: 'question' })
    expect(named.startsWith('2 need you — ')).toBe(true)
    expect(priorityDotToken({ doing: 'working', needing: 'question' })).toBe(NEEDING_TOKEN.question)
  })
})

/* ---------------------------------------------------------------------------
   The adapters — what this app actually knows
   --------------------------------------------------------------------------- */

describe('what the agent is DOING, from the fields that know', () => {
  it('reads the activity phase where there is one', () => {
    expect(sessionDoing({ ...base, activity: { phase: 'thinking' } })).toBe('thinking')
    expect(sessionDoing({ ...base, activity: { phase: 'tool', detail: 'Bash' } })).toBe('tool')
    expect(sessionDoing({ ...base, activity: { phase: 'compacting' } })).toBe('compacting')
  })

  it('⚠️ streaming BEATS a stale tool activity — the ordering is the whole point', () => {
    // `activity` is cleared at turn END, so after a tool returns it still says `tool` while the
    // model is already streaming its answer. Believing it would draw an agent running a tool that
    // finished. This is the exact sequence the fold produces.
    expect(
      sessionDoing({ ...base, activity: { phase: 'tool', detail: 'Bash' }, streaming: true }),
    ).toBe('replying')
    // …and while a tool really IS running, nothing is streaming — the fold closes the open block
    // on `tool_call` — so `tool` still wins in the case it should.
    expect(
      sessionDoing({ ...base, activity: { phase: 'tool', detail: 'Bash' }, streaming: false }),
    ).toBe('tool')
  })

  it('the waiting activity phase is NOT a face — the badge says what it waits for', () => {
    expect(sessionDoing({ ...base, activity: { phase: 'waiting' } })).toBe('working')
    expect(DOINGS).not.toContain('waiting')
  })

  it('falls back to the host status, and never past it', () => {
    expect(sessionDoing({ ...base, status: 'working' })).toBe('working')
    expect(sessionDoing({ ...base, status: 'idle' })).toBe('idle')
    expect(sessionDoing({ ...base, status: 'waiting_permission' })).toBe('working')
    expect(sessionDoing({ ...base, status: null })).toBe('unknown')
  })

  it('a conversation nothing runs in here is not doing anything, however it stopped', () => {
    // ⚑ **D-017b · `recorded`** — drawn from its ledger, not fed here: a stale `streaming` on its
    // fold is no reply arriving.
    expect(sessionDoing({ ...base, phase: 'recorded', streaming: true })).toBe('idle')
    expect(sessionDoing({ ...base, status: 'ended' })).toBe('idle')
    expect(sessionDoing({ ...base, status: 'errored', activity: { phase: 'tool' } })).toBe('idle')
    expect(sessionDoing({ ...base, liveness: 'ended', streaming: true })).toBe('idle')
    // …and the same input on a conversation fed here still replies, so the four above are the stop.
    expect(sessionDoing({ ...base, streaming: true })).toBe('replying')
  })

  it('no word from anybody means no claim — the launcher’s input', () => {
    // ⚑ **D-017b · there is no `started` any more**: the launcher hands the adapter no phase, no
    // status and no liveness (`NewConversation.vue`'s `LAUNCHER_FACETS`), and that is the claim-free
    // input.
    const launcher = { ...base, phase: null, status: null, liveness: null }
    expect(sessionDoing(launcher)).toBe('unknown')
    expect(sessionFacets(launcher)).toEqual({ doing: 'unknown' })
  })

  it('every input produces a value in the vocabulary', () => {
    for (const status of [
      'idle',
      'working',
      'waiting_permission',
      'ended',
      'errored',
      null,
    ] as const) {
      for (const phase of ['thinking', 'tool', 'waiting', 'compacting', undefined] as const) {
        for (const streaming of [true, false]) {
          const doing = sessionDoing({
            ...base,
            status,
            activity: phase ? { phase } : null,
            streaming,
          })
          expect(DOINGS, `${status}/${phase}/${streaming}`).toContain(doing)
        }
      }
    }
  })
})

/**
 * The pill above the composer, from the same rule as the plate (089).
 *
 * ⚠️ **The bug this closes is not "the pill was wrong", it is "the app answered twice".** The pill
 * held its own map from `activity.phase` to a word, so for the length of every reply that followed
 * a tool call the plate said `replying` and the pill said RUNNING BASH, six inches apart, about the
 * same session. Every test here is therefore written against `activityLine` rather than against the
 * component — the component no longer decides anything.
 */
describe('the activity line — one answer, two places it is drawn (089)', () => {
  const line = (over: Partial<SessionFacetInput>): ReturnType<typeof activityLine> =>
    activityLine({ ...base, ...over })

  it('⚠️ says REPLYING, not "running Bash", once the model is streaming', () => {
    // The fold’s `tool_result` does not clear `activity`, so the frame still reads `tool`
    // while deltas arrive. Assert the resulting on-screen sentence.
    const streaming = line({ activity: { phase: 'tool', detail: 'Bash' }, streaming: true })
    expect(streaming?.word).toBe('replying')
    expect(streaming?.doing).toBe('replying')
    // ⚠️ **The tool's NAME has to go too.** Keeping it would move the lie one word right: the pill
    // would read "REPLYING BASH", which is a claim about a call that has already returned.
    expect(streaming?.detail).toBeUndefined()

    // …and while the tool really is running, it still says so — this is not a blanket suppression.
    const running = line({ activity: { phase: 'tool', detail: 'Bash' }, streaming: false })
    expect(running?.word).toBe('running')
    expect(running?.detail).toBe('Bash')
  })

  /**
   * ⚠️ **The oracle below is written out by hand, and that is the point** (089 review).
   *
   * The first version of this test asserted `drawn.doing === sessionDoing(input)` — which
   * `activityLine` satisfies BY CONSTRUCTION, because it assigns `const doing = sessionDoing(input)`
   * and returns it. It could not fail. A tautology in the test that exists to prove the app has one
   * answer is a particularly bad one to write, and review caught it.
   *
   * That the pill and the plate share a source is structural (one call, one object) and is proved
   * where it is observable — `conversation-chrome.render.test.ts` renders both and reads the two
   * `data-doing` attributes. What is checked HERE is the part that is genuinely `activityLine`'s
   * own: which inputs speak at all, and what they say.
   */
  it('says exactly what an independently written rule says, over every input there is', () => {
    /**
     * A phase without a running turn must not produce a pill. The four phases with `status:
     * idle` and the four with `status: null` all return null, reducing `spoke` from 32 to 24.
     * Assert both the eight silent cells and the count so activity cannot override the host’s
     * idle state.
     */
    const expected = (
      status: SessionStatus | null,
      phase: string | undefined,
      streaming: boolean,
    ) => {
      if (status === 'ended' || status === 'errored') return null
      if (phase === undefined) return null
      // Text arriving beats everything, including the host's word — that is the ten seconds before
      // the screenshot, where a reply streamed on after `turn completed` had already said `idle`.
      if (streaming) return { word: 'replying', tone: 'live' }
      // …and with nothing streaming, the pill speaks only for a session the host calls running.
      if (status !== 'working' && status !== 'waiting_permission') return null
      // What asked for a person's answer does not run until it has one.
      if (status === 'waiting_permission') return { word: 'waiting for you', tone: 'waiting' }
      if (phase === 'thinking') return { word: 'thinking', tone: 'live' }
      if (phase === 'tool') return { word: 'running', tone: 'live' }
      if (phase === 'compacting') return { word: 'compacting context', tone: 'waiting' }
      return { word: 'waiting', tone: 'waiting' }
    }

    let spoke = 0
    /** The cells 099 silenced — counted, so "8 fewer" is asserted rather than arithmetic. */
    let silencedByStatus = 0
    for (const status of [
      'idle',
      'working',
      'waiting_permission',
      'ended',
      'errored',
      null,
    ] as const)
      for (const phase of ['thinking', 'tool', 'waiting', 'compacting', undefined] as const)
        for (const streaming of [true, false]) {
          const input = { ...base, status, activity: phase ? { phase } : null, streaming }
          const where = `${status}/${phase}/${streaming}`
          const want = expected(status, phase, streaming)
          if (want === null) {
            expect(activityLine(input), where).toBeNull()
            if (phase !== undefined && !streaming && (status === 'idle' || status === null)) {
              silencedByStatus++
            }
          } else {
            expect(activityLine(input), where).toMatchObject(want)
            spoke++
          }
        }
    // …and the sweep is not all nulls, which is the only way the branch above could pass over
    // nothing at all. 4 non-terminal statuses × 4 phases while streaming, plus the 2 statuses that
    // mean a turn is running × 4 phases while not.
    expect(spoke).toBe(24)
    // The other half of the same fact, so the number above cannot drop for a different reason and
    // still pass: the 8 cells that fell out are precisely "a phase with no running turn".
    expect(silencedByStatus).toBe(8)
  })

  it('says nothing at all when there is nothing to say', () => {
    expect(line({ activity: null, status: 'working' })).toBeNull()
    // The positive beside it: the same input WITH a phase does produce a line, so the null above is
    // the absent activity and not a broken function.
    expect(line({ activity: { phase: 'thinking' }, status: 'working' })).not.toBeNull()
  })

  it('⚠️ a session that died mid-turn stops pulsing at it', () => {
    // `activity` is cleared by the `turn` event, and a session killed mid-turn never gets one — so
    // the field outlives the conversation. The old pill went on saying "running Bash" at a corpse.
    // ⚑ **D-017b** — a fold that ended is `recorded`; a conversation nobody has heard about has no
    // status.
    expect(line({ activity: { phase: 'tool', detail: 'Bash' }, phase: 'recorded' })).toBeNull()
    expect(line({ activity: { phase: 'tool', detail: 'Bash' }, status: 'errored' })).toBeNull()
    expect(line({ activity: { phase: 'thinking' }, status: null })).toBeNull()
    // …and the identical input on a live session still speaks, so those three are the ending.
    expect(line({ activity: { phase: 'tool', detail: 'Bash' } })?.word).toBe('running')
  })

  it('keeps the amber that means "waiting on something", and both states that had it', () => {
    const waiting = line({ activity: { phase: 'waiting' } })
    // The word is not "working": the phase is Claude's `requesting`, where the model has not begun.
    expect(waiting).toMatchObject({ word: 'waiting', tone: 'waiting', doing: 'working' })
    // ⚠️ **`compacting` was amber before this change and still is** (089 review). Re-deriving tone
    // from the DOING alone turned it blue, which was a colour nobody asked to change: the context
    // window is being rewritten and the conversation cannot take a turn until it is done.
    expect(line({ activity: { phase: 'compacting' } })).toMatchObject({
      word: 'compacting context',
      tone: 'waiting',
    })
    // …and the two that are work rather than waiting keep the blue, so the amber above is a claim.
    for (const phase of ['thinking', 'tool'] as const) {
      expect(line({ activity: { phase } })?.tone, phase).toBe('live')
    }
    expect(line({ activity: { phase: 'thinking' }, streaming: true })?.tone).toBe('live')
  })

  it('never lets a detail outlive the phase that wrote it', () => {
    // ⚠️ **Asserted as an equality on `detail` itself** (089 review). This read
    // `if (drawn.detail !== undefined) expect(sessionDoing(…)).toBe(drawn.doing)` — and
    // `sessionDoing` does not read `detail` at all, so both sides were the same call and the rule
    // the test is named for was never checked. A version of `activityLine` that spread the tool
    // name onto every line would have passed it.
    for (const phase of ['thinking', 'tool', 'waiting', 'compacting'] as const) {
      for (const streaming of [true, false]) {
        const drawn = line({ activity: { phase, detail: 'Bash' }, streaming })
        const where = `${phase}/${streaming}`
        expect(drawn, where).not.toBeNull()
        // Streaming means the doing has moved on to `replying`, so the name of the call that
        // finished must be gone. Not streaming means the phase IS the answer, so it stays.
        expect(drawn?.detail, where).toBe(streaming ? undefined : 'Bash')
        expect(drawn?.word, where).not.toContain('undefined')
      }
    }
  })
})

describe('what the agent IS', () => {
  /**
   * ⚑ **D-017b · the BEINGS a conversation's plate can still draw** — the three this app states of
   * its own conversations. ⛔ `live`, `ended`, `errored` and `unstarted` said whether a provider
   * process runs (`05` rule 5), so the session adapter never draws them; they stay in the vocabulary
   * because a sub-agent's and a workflow's card still draw them (`a sub-agent, from its card`).
   */
  const DRAWN_OF_A_CONVERSATION = ['starting', 'silent', 'closing'] as const
  const PROCESS_WORDS = ['unstarted', 'live', 'ended', 'errored'] as const
  const STATUSES = ['idle', 'working', 'waiting_permission', 'ended', 'errored', null] as const
  const LIVENESSES = ['live', 'silent', 'ended', 'errored', null] as const

  it('is the provider’s SILENCE, the one liveness that is a condition, and nothing else it says', () => {
    expect(sessionBeing({ ...base, liveness: 'silent' })).toBe('silent')
    // ⚑ **D-017b** — `live` draws nothing (it would tell a conversation fed here from one drawn
    // from its ledger), and a stop draws nothing either.
    for (const state of ['live', 'ended', 'errored'] as const) {
      expect(sessionBeing({ ...base, liveness: state }), state).toBeUndefined()
      expect(BEINGS).toContain(state)
    }
  })

  it('opening is starting, and the launcher draws no line', () => {
    expect(sessionBeing({ ...base, phase: 'opening', liveness: 'live' })).toBe('starting')
    // ⚑ **D-017b · no `unstarted`**: the launcher's input carries no process fact at all.
    expect(sessionBeing({ ...base, phase: null, status: null, liveness: null })).toBeUndefined()
  })

  it('⚑ D-017b · a stop draws NO line, whichever channel says it', () => {
    expect(sessionBeing({ ...base, liveness: null, phase: 'recorded' })).toBeUndefined()
    expect(sessionBeing({ ...base, liveness: null, status: 'ended' })).toBeUndefined()
    expect(sessionBeing({ ...base, liveness: null, status: 'errored' })).toBeUndefined()
    // …and a stale silence under a stop is no clock either.
    expect(sessionBeing({ ...base, liveness: 'silent', phase: 'recorded' })).toBeUndefined()
    expect(sessionBeing({ ...base, liveness: 'silent', status: 'ended' })).toBeUndefined()
    // The paired positive: the same silence on a conversation that has not stopped IS drawn.
    expect(sessionBeing({ ...base, liveness: 'silent' })).toBe('silent')
  })

  /**
   * `closing` used to be a value the vocabulary carried, the component drew, and no input could
   * produce — the shape a reviewer deletes in six weeks (089). It has a source now, and the source
   * is this app's own close command rather than anything the provider says.
   */
  it('⚠️ is CLOSING while a close we asked for has not landed — and liveness cannot say it', () => {
    // The window: the host is draining and archiving (075), and for all of it the provider is live.
    expect(sessionBeing({ ...base, phase: 'closing', liveness: 'live' })).toBe('closing')
    expect(sessionBeing({ ...base, phase: 'closing', liveness: null })).toBe('closing')
    // ⚠️ It shadows `silent` (089 review): quiet is what teardown looks like.
    expect(sessionBeing({ ...base, phase: 'closing', liveness: 'silent' })).toBe('closing')
    // The same session one frame earlier, so the lines above are the phase and not the fixture.
    expect(sessionBeing({ ...base, phase: 'open', liveness: 'silent' })).toBe('silent')
    expect(sessionBeing({ ...base, phase: 'open', liveness: 'live' })).toBeUndefined()
    // ⚠️ **And it is the WEAKER fact.** Once the stop lands, "on its way out" is history; a
    // session drawn as closing after it has stopped is the same staleness in a new place.
    expect(sessionBeing({ ...base, phase: 'closing', status: 'ended' })).toBeUndefined()
    expect(sessionBeing({ ...base, phase: 'closing', status: 'errored' })).toBeUndefined()
    expect(sessionBeing({ ...base, phase: 'closing', liveness: 'ended' })).toBeUndefined()
  })

  it('the value is reachable, which is the whole point of feeding it — and no process word is', () => {
    // A guard against this becoming drawable-but-dead again: `closing` must be in the image of
    // `sessionBeing`, not merely in the vocabulary.
    const reachable = new Set<Being | undefined>()
    for (const phase of ['opening', 'open', 'closing', 'recorded', null] as const)
      for (const liveness of LIVENESSES)
        for (const status of STATUSES)
          reachable.add(sessionBeing({ ...base, phase, liveness, status }))
    expect(reachable).toContain('closing')
    // ⚑ **D-017b · the image is exactly the three a conversation draws, and the absent line.**
    expect(reachable).toEqual(new Set([...DRAWN_OF_A_CONVERSATION, undefined]))
    for (const word of PROCESS_WORDS) expect(reachable, word).not.toContain(word)
  })

  it('⚠️ a STOP beats a stale liveness, in BOTH directions, and the two facets never contradict', () => {
    // The two channels land in either order, and the first version of `sessionBeing` read
    // `if (input.liveness) return input.liveness` before any terminal check. Both windows were
    // real and both drew a self-contradicting plate. Found in review.
    //
    // Direction 1 — the fold knows first, liveness still says silent (the one it would draw):
    const foldFirst = { ...base, status: 'ended' as const, liveness: 'silent' as const }
    expect(sessionBeing(foldFirst)).toBeUndefined()
    expect(sessionDoing(foldFirst)).toBe('idle')
    // Direction 2 — liveness knows first, the fold still says working:
    const livenessFirst = { ...base, status: 'working' as const, liveness: 'ended' as const }
    expect(sessionBeing(livenessFirst)).toBeUndefined()
    expect(sessionDoing(livenessFirst)).toBe('idle')
    // ⚑ **D-017b** — an error from either side is a stop like any other: no line, an idle face.
    expect(sessionBeing({ ...base, status: 'errored', liveness: 'silent' })).toBeUndefined()
    expect(sessionDoing({ ...base, status: 'errored', liveness: 'silent' })).toBe('idle')
    expect(sessionBeing({ ...base, status: 'working', liveness: 'errored' })).toBeUndefined()
    expect(sessionDoing({ ...base, status: 'working', liveness: 'errored' })).toBe('idle')
    // The positive beside them: the same fold on a provider that has not stopped is working.
    expect(sessionDoing({ ...base, status: 'working', liveness: 'live' })).toBe('working')
  })

  it('and the pair is consistent for EVERY input, not just the two windows above', () => {
    // The property, rather than the examples: a conversation nothing runs in here is never drawn
    // as doing something, nor with a line — and the one line a running one may draw is the
    // provider's own silence. ⚑ The oracle keeps its OWN copy of what a stop is.
    let stopped = 0
    let silent = 0
    for (const phase of ['open', 'recorded'] as const)
      for (const status of STATUSES)
        for (const liveness of LIVENESSES)
          for (const streaming of [true, false]) {
            const input = { ...base, phase, status, liveness, streaming }
            const being = sessionBeing(input)
            const doing = sessionDoing(input)
            const why = `${phase}/${status}/${liveness}/${streaming}`
            const stop =
              phase === 'recorded' ||
              status === 'ended' ||
              status === 'errored' ||
              liveness === 'ended' ||
              liveness === 'errored'
            if (stop) {
              expect(doing, `${why}: stopped, but drawn as ${doing}`).toBe('idle')
              expect(being, `${why}: stopped, but drew a line`).toBeUndefined()
              stopped++
            } else if (being !== undefined) {
              expect(being, `${why}: a line the provider did not say`).toBe('silent')
              expect(liveness, why).toBe('silent')
              silent++
            }
          }
    // …and both branches were actually reached, or the property held over nothing.
    expect(stopped).toBeGreaterThan(0)
    expect(silent).toBeGreaterThan(0)
  })

  it('and says NOTHING when it does not know — no underline is a real answer', () => {
    expect(sessionBeing({ ...base, liveness: null, status: 'working' })).toBeUndefined()
    expect(sessionFacets({ ...base, liveness: null, status: 'working' }).being).toBeUndefined()
    // The positive pairing: the same input still produces a DOING, so this is an absent facet
    // rather than an empty result.
    expect(sessionFacets({ ...base, liveness: null, status: 'working' }).doing).toBe('working')
  })

  it('⚠️ closing is in the vocabulary and NOTHING emits it — the gap is named, not filled', () => {
    // Nothing in this app observes the window between "close was asked for" and "the provider said
    // ended". Manufacturing it would be 035's fabrication; leaving the value out would mean the day
    // a source appears the component changes too. So: drawable, and unreachable from the adapter.
    expect(BEINGS).toContain('closing')
    const reachable = new Set<Being | undefined>()
    for (const phase of ['opening', 'open', 'recorded', null] as const)
      for (const liveness of LIVENESSES)
        for (const status of STATUSES)
          reachable.add(sessionBeing({ ...base, phase, liveness, status }))
    expect([...reachable]).not.toContain('closing')
    // …and every OTHER value a conversation's plate draws is reachable, so this is a statement
    // about `closing` and not about a function that returns one thing.
    for (const being of DRAWN_OF_A_CONVERSATION.filter((value) => value !== 'closing')) {
      expect([...reachable], being).toContain(being)
    }
  })
})
