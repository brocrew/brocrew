import type { ConversationWait } from '../../../../shared/task-contracts'
import type { AgentState, AgentStateArmFacts } from '../../../../shared/agent-state-contracts'
import { SCHEDULED, agentStateArm, agentStateWords } from '../../../../shared/agent-state'
import { BACKGROUND_WORD } from '../background-work'
import { WORK_STATE_WORD } from '../work-report'
import { type AgentFacets, DOING_WORD, NEEDS_YOU, summonsAttention } from './facets'

/* ---------------------------------------------------------------------------
   The coarse word — the same answer, for a surface that has room for one word
   --------------------------------------------------------------------------- */

/**
 * What a TEXT surface says about a session — the top bar's pill and the rail row's word (099).
 *
 * Use the plate's shared derivation for status words too. Reading raw fold status independently can make the header and rail say Idle while {@link sessionDoing} renders a working plate.
 *
 * ⚠️ **It takes {@link AgentFacets}, not {@link SessionFacetInput}, and that is deliberate.** A
 * function of the facets is a PROJECTION of the answer the plate is already drawing; a function of
 * the input would be a second derivation, which is the thing being removed. There is no arrangement
 * of arguments by which this can disagree with the plate — it cannot see the fields the plate reads.
 */
export const STANDINGS = [
  'unknown',
  'idle',
  /**
   * ⛔ **Not driving a turn, and something it started is still running** (250) — see
   * {@link AgentFacets.detached}.
   *
   * ⚠️ **A distinct word rather than a re-used `working`**, and the reason is what a person READS,
   * not what the app would then do.
   *
   * ⛔ **An earlier draft of this note gave two reasons and the adversarial pass over 250's diff
   * falsified both.** It said `working` here would make *"the composer read as busy"* and the pill
   * *"pulse blue"*. Neither is a thing this app does: nothing gates the composer on `standingOf` —
   * `ConversationPane` reads its state off the conversation (`composerState`) and computes the
   * frozen hint from `control.pending` (⚠️ **737 · corrected**: this said it disabled the composer
   * on `record.busy || control.ended`, which is the plan-leave button's guard) — and `.liveness.live` sets border, background and colour with no
   * animation anywhere. The tone `background` takes IS `live`, deliberately, so the pill already
   * looks the same as a working one.
   *
   * ⚑ **The real reason is the sentence.** `working` claims the agent is taking a turn, and it is
   * not; the rail would print `claude · working` at a conversation whose composer is free, which is
   * `042`'s lie in the other direction. This word says both true things at once — the conversation
   * is yours again AND the machine is not finished — and it is `248`'s own, so a person meets one
   * phrase for one fact (`222` §4).
   */
  'background',
  /**
   * 🔴 **F036 · not driving a turn, and ANOTHER AGENT waits on an answer from this one** — see
   * {@link AgentFacets.owes}. ⚑ Where the one order ranks it: below *waiting on an answer*, above the
   * background and the schedule — a question put to it holds its asker, and only it can move that.
   * ⛔ Not `elsewhere`: that family is *another agent owes the next move*, and here this one owes it.
   * ⛔ No new tone or mark, `elsewhere`'s rule: the WORD is the fix.
   */
  'owes',
  /**
   * 🔴 **Not driving a turn, nothing running, and something will wake it later** (258) — see
   * {@link AgentFacets.scheduled}.
   *
   * Represent a pending schedule even when the background registry is empty.
   *
   * ⚠️ **Below `background` on purpose, and the order is a fact rather than a taste.** Something
   * RUNNING is happening now; something scheduled is not happening at all yet. With both true, the
   * one word this surface has must name the one a person could still act on — and `248`'s bar is
   * the only one of the two with a Stop button behind it.
   *
   * ⛔ **And it is a distinct word rather than a re-used `idle`, which is the entire complaint.**
   * `042`'s ruling stands untouched: *"idle means we are no longer driving a turn"*, and that is
   * still true here — the plate keeps the idle face. What was never true is that a one-word surface
   * could stop there while the machine had a 2 a.m. appointment.
   */
  'scheduled',
  /**
   * 🔴 **THE WORD `621` REFUSED TO CHOOSE, AND THIS IS THE CHOICE** (636, `621` §5.2 ·
   * `HO-096` §4) — not driving a turn, and **the next move belongs to ANOTHER AGENT.**
   *
   * ⛔ **`621` stopped exactly here and said why:** *"`waiting-on-a-worker` must NOT become the
   * `waiting` standing. It asks nobody for anything; the renderer needs a new word and that is a
   * design decision I did not make."*
   *
   * ## ⚑ What the word has to be true of — TWO of a conversation's waits, and the pair is provable
   *
   * ⛔ **`waiting-on-a-worker`** — this conversation handed work out and that work is still open.
   * The holder of handed-out work is always an AGENT: `RuntimeHost.recordTheGive` is the one
   * writer of `work_given`, and every one names an owner that is an agent's conversation — a
   * give's, or one that took a person's request on (`take_on_work`, D-016 · commit 6) — ⚠️ **so a
   * person can never be the worker.**
   *
   * ⛔ **`waiting-on-an-answer`** — this conversation asked about work it HOLDS and nobody has
   * answered. The answerer is the conversation that gave it that work — an agent; a question about
   * work a person gave goes to a person, which the host's verdict reads as *needs you* first
   * (`theWaitAsTheHostOwesIt`).
   *
   * 🔴 **So both are *another agent owes the next move*, and NEITHER is ever a person's** — which
   * is precisely why neither may be a {@link Needing} (*what the agent needs FROM YOU*) and why
   * neither may raise `waiting`. ⚑ The third, `waiting-on-a-person`, is a person's by
   * construction and raises `waiting` — {@link waitSummonsAPerson}.
   *
   * ## ⚠️ One member and not two, and the shape it copies is `waiting`'s
   *
   * ⛔ **`background` and `scheduled` are two words because they are two facts a person acts on
   * differently** — one has a Stop button behind it, the other has an appointment. ⚑ **These two
   * are one fact at this altitude**: nobody at this machine can move either of them along, and
   * `081`'s rule for a one-word surface is that it says the most important thing rather than every
   * thing. ⚠️ **The distinction is not lost** — it is where `waiting`'s is, in
   * {@link standingWord}, which names WHICH wait exactly as it names which needing.
   *
   * ## ⛔ It brings no new badge, no new glyph and no new tone
   *
   * ⚑ `250`'s rule, applied twice over: *"inventing a mark would be a design decision this
   * dispatch has no design behind"*. ⚠️ See {@link STANDING_TONE}, where the blank is argued rather
   * than defaulted.
   *
   * ## ⚑ D-017 · where each of the two ranks — the one order's answer, not this file's
   *
   * ⚑ **`waiting-on-an-answer` is the one state's *waiting on an answer from <name>*** (R19) — a
   * card routed to another conversation reaches it too ({@link theWaitHere}) — so it ranks where
   * {@link agentStateArm} ranks it: above the background and the schedule. ⚑ **D-036 ·
   * `waiting-on-a-worker` is the one state's *waiting on <name>*** — work it gave out, still open —
   * and ranks where this standing always ranked it: below the schedule, above *idle*.
   */
  'elsewhere',
  /**
   * 🔴 **D-006 · F018 — idle, and the work it holds is not being worked on** — see
   * {@link AgentFacets.work}. ⚑ **Below `background`, `scheduled` and both `elsewhere`s**: each of
   * those is something that will move it (a process, a wake-up, another agent), and this is the
   * state with nothing to. ⛔ No new tone or mark, `elsewhere`'s rule: the WORD is the fix.
   */
  'stalled',
  /**
   * The idle agent's latest assigned work is answered. Rank stalled open work above answered work.
   */
  'answered',
  'working',
  'waiting',
] as const

export type Standing = (typeof STANDINGS)[number]

/**
 * 🔴 **Which of the waits is a PERSON's — the single-member split, in ONE place** (636).
 *
 * ⛔ **`summonsAttention`'s shape, one vocabulary over, and for its reason exactly**: `446` had to
 * widen four copies of a closed set for one new member, and `037`'s rule is that a rule stated in
 * two places is a rule free to be forgotten in one.
 *
 * `waiting-on-a-person` means an unresolved permission or question only the person can settle. It matches `NEEDINGS`, raises waiting, joins the rail's needing count and uses the attention color.
 *
 * 🔴 **It is NOT a double count.** A permission parked in this conversation already
 * reaches `waiting` through `control.pending` and {@link needingFor}; what this ADDS is the case
 * that fold cannot see — `passQuestionUp` writes `request_routed{to:'a-person'}` into the passer's
 * ledger and the transcript draws no card for it (`394`'s ruling, reaffirmed at `437`), so
 * `pending` is 0 while a person genuinely owes an answer. ⛔ **That is `621` F2, and this line is
 * the half of it a facet can close.**
 *
 * ⚑ **A conversation's wait only** — the cast asked it of a piece's state for `654`'s tint, which
 * went with the given-out lines (PM ruling, 2026-10-01). ⛔ So *replied* — a piece a person gave,
 * whose owner's turn ended with it open (F083: it read *waiting on you* until then) — cannot be
 * handed it: the type keeps it out, and it is said on the piece only and is never *needs you* (plan
 * ruling 9).
 */
export function waitSummonsAPerson(waiting: ConversationWait | undefined): boolean {
  return waiting === 'waiting-on-a-person'
}

export function standingOf(facets: AgentFacets): Standing {
  // ⚑ **D-017b · no standing says whether it stopped** (`05` rule 5): a conversation nothing is
  // doing anything in reads by the one state, like any other.
  //
  // ⚠️ **Blocked on you outranks the DOING, because it is the more specific fact and the one that
  // has to reach the user** (063/079 §5). An open permission or question is proof a turn is in
  // flight whatever the status column has caught up to; `plan` is deliberately not here, since a
  // go-ahead blocks nothing and can be pressed whenever.
  //
  // Rank needing attention above background work: a permission freezes the composer while detached work blocks nothing. Keep {@link summonsAttention} as the shared predicate, also used by `SessionShelf.vue`. `agent-state.test.ts` and `status-agreement.dom.test.ts` retain independent expected values.
  //
  // 🔴 **636 · and what a person owes that this record cannot see joins it here** (`621` §5.2) —
  // ⚑ **D-017 · R19: as the HOST read it**, carried on the wait (`theWaitIn`): a question asked of a
  // person or passed up to one, a decision, a rules ask. ⚑ **It is an OR and not a second branch**
  // because the two sources answer one question: a card parked in this conversation reaches it
  // through `pending`, and the rest through the ledger read `pending` cannot see. ⚠️ See
  // {@link waitSummonsAPerson}, where the not-a-double-count argument lives.
  //
  // ⚑ **D-017 · R11 — ranked by the ONE order** ({@link agentStateArm}, `shared/agent-state.ts`),
  // the one `list_agents` and `get_agent_status` rank this conversation by: *needs you*, *active*,
  // *waiting on an answer from <name>* (R19), *running in the background*, *scheduled*, *waiting on
  // <name>* (D-036), *idle*. ⚑ This standing only maps its arms onto the words a one-word surface
  // has, and refines two of them: `unknown` (the host has said nothing) and an idle plate's work
  // (D-006).
  const arm = agentStateArm(armFactsOf(facets))
  if (arm === 'needs-you') return 'waiting'
  // ⚠️ **`unknown` keeps its precedence, deliberately** (250). It means the host has said nothing
  // about this session at all, and *"we do not know what this is doing"* is a larger caveat than
  // *"and something is running"*. `081`'s faceless ring is a refusal to claim, and a refusal that
  // can be talked over by a smaller fact is not one.
  if (facets.doing === undefined || facets.doing === 'unknown') return 'unknown'
  switch (arm) {
    // Every busy DOING is a kind of working, which is exactly what a one-word surface can say.
    // ⚠️ **A working session with background work stays `working`, and that is not a gap.** The
    // word is already true, the registry is on screen underneath it, and `081`'s rule for a
    // one-word surface is that it says the most important thing rather than every thing.
    case 'active':
      return 'working'
    // 🔴 **636 · R19 — another agent owes this conversation an answer**: `HO-095` §5.1's *"BroBot's
    // header, avatar and rail row read `Idle` while Task #1 was being worked on by Ada"*, one wait
    // over. ⚑ Above the background: an unanswered question holds the conversation.
    case 'waiting-on-an-answer':
      return 'elsewhere'
    // ⚑ **F036 · another agent waits on an answer from this one** — its own standing, ranked where
    // the one order ranks it: below *waiting on an answer*, above the background.
    case 'owes-an-answer':
      return 'owes'
    // Rank background above scheduled: work happening now takes precedence over a future wake and has a Stop action. Neither should be flattened to idle.
    case 'in-the-background':
      return 'background'
    case 'scheduled':
      return 'scheduled'
    // ⚑ **D-036 · work it gave out is still open** — the one state's own arm now, ranked where this
    // standing always ranked it (below the schedule), and said with who holds it.
    case 'waiting-on-a-worker':
      return 'elsewhere'
    // For an idle plate, distinguish stalled open work from work already answered rather than interpreting every idle agent as stuck.
    case 'idle':
      if (facets.work?.state === 'stalled') return 'stalled'
      return facets.work?.state === 'answered' ? 'answered' : 'idle'
  }
}

/**
 * ⚑ **D-017 · R11 — the facets as the one order's questions** ({@link agentStateArm}), asked by
 * {@link standingOf} in the host's own order, so the word and the host's state cannot rank one
 * conversation's facts two ways.
 *
 *  - **needs you** — a live card here that a person answers ({@link summonsAttention}),
 *    or the wait the HOST says is a person's ({@link waitSummonsAPerson}) — ⚑ **D-017 · R19: its
 *    verdict, not this window's** (`theWaitIn`, off `ConversationWaiting.needsYou`): a question asked
 *    of a person or passed up to one, a decision, a rules ask, which this window may not hold.
 *    ⚠️ A card routed to another conversation is not a person's (R19): the needing handed in here has
 *    already left it out ({@link forAPerson}).
 *  - **active** — a DOING that is a kind of working; `unknown` is not one.
 *  - **waiting on an answer** — the wait the host says another conversation owes (R19), whose
 *    state names it.
 *  - **owes an answer** — F036 · another conversation waits on this one's answer, as the host's
 *    state says it ({@link AgentFacets.owes}).
 *  - **the background and the schedule** — the two facets the registries feed.
 *  - **waiting on a worker** — the wait the host says holds work this one gave out (D-036), whose
 *    state names its holders.
 */
function armFactsOf(facets: AgentFacets): AgentStateArmFacts {
  return {
    needsYou: summonsAttention(facets.needing) || waitSummonsAPerson(facets.waiting),
    active: facets.doing !== undefined && facets.doing !== 'idle' && facets.doing !== 'unknown',
    waitingOnAWorker: facets.waiting === 'waiting-on-a-worker',
    waitingOnAnAnswer: facets.waiting === 'waiting-on-an-answer',
    owesAnAnswer: facets.owes !== undefined,
    inTheBackground: facets.detached === true,
    scheduled: facets.scheduled === true,
  }
}

/**
 * ⚑ **F023 · which of the two things it left behind the plate's mark shows** — a command running in
 * the background or a scheduled wake-up — ⚑ **D-017 · R11: ranked by the ONE order**
 * ({@link agentStateArm}): the background first, as every word reads them. `null` for neither.
 */
export function workLeftBehind(
  facets: Pick<AgentFacets, 'detached' | 'scheduled'>,
): 'background' | 'scheduled' | null {
  const arm = agentStateArm({
    needsYou: false,
    active: false,
    waitingOnAnAnswer: false,
    inTheBackground: facets.detached === true,
    scheduled: facets.scheduled === true,
    waitingOnAWorker: false,
  })
  return arm === 'in-the-background' ? 'background' : arm === 'scheduled' ? 'scheduled' : null
}

/**
 * ⛔ **What a row SAYS, which is the standing except that *needs you* names what it is waiting for**
 * (203, from 195 H3).
 *
 * `standingOf` folds an open permission and an open question into one standing, `waiting`, and that
 * fold is correct for a one-word surface — but the words that tell them apart existed ONLY in
 * {@link accessibleName}. `NEEDING_WORD.permission` was *"waiting on you (permission)"*; a sighted
 * person read `codex · waiting` for both, and the two are not the same ask: a permission FREEZES the
 * composer (063), a question holds the turn.
 *
 * ⚠️ **`plan` is deliberately absent from this** — from `waiting`'s own needing, and from the
 * detail beside *needs you* when the host reports a person's wait and a go-ahead is open. A go-ahead
 * blocks nothing and can be pressed whenever — {@link standingOf} says so — so a row holding one
 * keeps its own doing word and wears the green check on its plate. Naming it here would be a second,
 * louder opinion than the one the design settled.
 */
export function standingWord(facets: AgentFacets, state?: AgentState): string {
  const standing = standingOf(facets)
  // ⚑ **F036 · *owes an answer to <name>*, in the one state's words** — off the state where the
  // caller holds it, else off the facet, which carries the same names.
  if (standing === 'owes') {
    if (state?.is === 'owes-an-answer') return agentStateWords(state)
    return facets.owes === undefined
      ? standing
      : agentStateWords({ is: 'owes-an-answer', to: facets.owes })
  }
  // ⚠️ **F023 re-worded this row's background word from `248`'s *still running*** to the PM's
  // *running in the background · <command>* — the registry's own head and the tool card keep
  // `BACKGROUND_WORD.running`; this is the ONE word every surface drawing an agent shows (rail row,
  // plate, palette), so those still cannot disagree with each other. The ENUM stays `background` —
  // `data-standing` is a key, and a key with a space in it is a key nobody can select on.
  // ⚑ **F023 · one state everywhere the agent appears, with the detail a person needs** — the
  // background command, and the time it next wakes (BroBot's findings: the rail said *scheduled*
  // while the plate said *idle*, and neither said what or when). ⚑ **D-017 · R11 — the one state's
  // own words** ({@link agentStateWords} of the host's state), the ones an agent reads about this
  // conversation, with its details; ⚠️ a caller that holds no state gets the arm's plain word.
  if (standing === 'background')
    return agentStateWords(
      state?.is === 'in-the-background' ? state : { is: 'in-the-background', what: null },
    )
  if (standing === 'scheduled')
    return agentStateWords(state?.is === 'scheduled' ? state : { is: 'scheduled', dueAt: null })
  // 🔴 **636 · the family is ONE standing and the row still says WHICH wait** — `waiting`'s own
  // shape three lines down, and the reason is the same: the fold is correct for a one-word
  // surface, and the words that tell the members apart may not live only in
  // {@link accessibleName}. ⛔ *waiting on a worker* and *waiting on an answer* are not the same
  // fact — one has nobody to chase and the other has the agent that gave this work out.
  //
  // ⚑ **`WORK_STATE_WORD` and not a phrase written here** — see this file's import, and `222` §4.
  // ⚠️ The ENUM stays `elsewhere`: `data-standing` is a key, and a key with a space in it is a key
  // nobody can select on (`250`'s line for `background`, which holds for every member).
  //
  // ⚠️ **The `undefined` arm is UNREACHABLE by construction** — {@link standingOf} returns
  // `elsewhere` only for the one order's two arms read off `facets.waiting` (`waiting-on-an-answer`
  // and `waiting-on-a-worker`, {@link armFactsOf}), and an absence is neither. ⛔ It is written
  // rather than cast because a `!` here would be this file asserting an invariant it does not hold,
  // and it is PINNED as an invariant instead of left as a claim
  // (`a-line-no-mutation-can-kill-is-not-carrying-its-rule`, answered by an assertion over
  // `everyFacetState()` rather than by an invented row).
  //
  // ⚑ **D-017 · R19 — *waiting on an answer from <name>*, in the one state's words**, where the
  // state names who owes it, ⚑ and D-036's *waiting on <name>* where it names who holds the work;
  // the Work tab's *waiting on an answer* or *waiting on a worker* where this window cannot name
  // them.
  if (standing === 'elsewhere') {
    if (state?.is === 'waiting-on-an-answer' || state?.is === 'waiting-on-a-worker') {
      return agentStateWords(state)
    }
    return facets.waiting === undefined ? standing : WORK_STATE_WORD[facets.waiting]
  }
  // 🔴 **D-006 · the Work tab's own words for the work** (`222` §4), and the outcome its owner
  // reported beside *answered*, as `list_tasks` says it.
  if (standing === 'stalled') return WORK_STATE_WORD.stalled
  // Use `agentStateWords`' active wording for a running turn, matching the rail and Graph. Keep the `working` key for `data-standing`; keys and displayed words serve different purposes.
  if (standing === 'working') return agentStateWords({ is: 'active' })
  if (standing === 'answered') {
    const outcome = facets.work?.state === 'answered' ? facets.work.outcome : null
    return outcome === null ? WORK_STATE_WORD.answered : `${WORK_STATE_WORD.answered} (${outcome})`
  }
  if (standing !== 'waiting') return standing
  // 🔴 **UI-008 · a person's answer or approval waiting is the one state's *needs you*** (F051).
  // ⛔ It said `waiting`, the standing's own key, while a conversation this window does not hold
  // said `agentStateWords`' *needs you* on the same rail, the pill *Waiting on you* and the card
  // *idle* — four words for one state. ⚑ The key stays `waiting`: `data-standing` is a key.
  // ⛔ Only a card that SUMMONS a person is named after it: a plan go-ahead beside a person's wait
  // is not what needs them (it blocks nothing), so it is not said here.
  return summonsAttention(facets.needing) ? `${NEEDS_YOU}: ${facets.needing}` : NEEDS_YOU
}

/**
 * 🔴 **The word under the PLATE — the DOING, except where the DOING is not the whole truth** (258).
 *
 * The avatar describes the agent, so detached processes and waiting crons can correctly leave its face idle. `SessionBot` in `SessionPanel.vue` also needs a word for background or scheduled work; derive that rule here through `standingOf` rather than a component-specific exception.
 *
 * ⚑ **So the rule lives with the vocabulary rather than in the component** (`223`: one predicate,
 * every consumer asks it). The next facet author changes `STANDINGS` and this function together, or
 * the test below fails; they cannot change one and leave a component holding the old list.
 *
 * ⚠️ **Scoped to exactly those two standings and nothing else**, which is `250`'s own scoping kept:
 * `standingWord` would say `working` where `DOING_WORD` says *using a tool*, and re-registering this
 * surface on the coarse word is a change nobody asked for. The two states here are the two where a
 * one-word answer has a SECOND fact to tell.
 *
 * 🔴 **UI-008 · and *needs you* outranks the DOING here too** (F051). ⛔ A question a person was
 * asked draws no card and its turn has ended, so the DOING is `idle` — and the card printed *idle*
 * under the plate while the rail, the pill and the tools said a person owes it an answer. ⚑ The
 * one order ranks *needs you* first ({@link agentStateArm}); this word does now, whatever the
 * avatar's face.
 */
export function plateWord(facets: AgentFacets, state?: AgentState): string {
  const standing = standingOf(facets)
  // Use the standing word when the idle face alone would omit another fact: needing an answer, owing one, work elsewhere, background work, a schedule, or the state of held work.
  return standing === 'waiting' ||
    standing === 'owes' ||
    standing === 'background' ||
    standing === 'scheduled' ||
    standing === 'elsewhere' ||
    standing === 'stalled' ||
    standing === 'answered'
    ? standingWord(facets, state)
    : // 🔴 **UI-004 · a running turn with nothing finer to say is the one state's *active*** — the
      // rail row, the Graph and the pill say it; ⚑ *thinking*, *using a tool*, *replying* and
      // *compacting* keep this card's finer register (`258`).
      standing === 'working' && facets.doing === 'working'
      ? standingWord(facets, state)
      : DOING_WORD[facets.doing ?? 'unknown']
}

/** A pill's register: the table's own word, first letter raised. One rule, so it cannot drift. */
function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** The word a person reads. `unknown` says we do not know, never a state we are guessing at. */
export const STANDING_LABEL: Record<Standing, string> = {
  unknown: 'Unknown',
  idle: 'Idle',
  // ⛔ **DERIVED from `248`'s table, not copied from it** (250, tightened by the adversarial pass over
  // its own diff). `background-work.ts`'s header states the rule this file has to obey: *"One
  // vocabulary, no call-site phrasing… no surface can name one state its own way."* Three literals
  // were written here first, in the one file whose whole subject is that two derivations of a fact
  // drift — and `BACKGROUND_WORD` is explicitly expected to be revised in its own file, so a copy
  // would go stale silently. ⚠️ Deliberately NOT "Background work", which names a category; the
  // table's word names what is happening, and the pill only capitalises it.
  background: capitalise(BACKGROUND_WORD.running),
  // ⛔ **DERIVED from the schedule vocabulary, not written twice** (258, on the rule `250` states
  // one line up). `SCHEDULED` is the word the bar's own heading is built from — *"1 job is still
  // scheduled"* — so the pill and the list cannot come to name one state two ways.
  scheduled: capitalise(SCHEDULED),
  // 🔴 **636 · the FAMILY, coarser than the row's word, and that is `waiting`'s own arrangement**
  // rather than a shortcut. ⛔ This table is `Record<Standing, string>` — one label per member —
  // and `waiting` has said one label over four different needings since `082` (*Needs you* since
  // UI-008), while {@link standingWord} names which. ⚑ Same here: the pill says the family, the
  // rail row says the member.
  //
  // ⚠️ **Not derived, because there is nothing to derive it from.** `background` and `scheduled`
  // above take their labels from the vocabulary that owns the fact; the two waits have per-member
  // phrases in `WORK_STATE_WORD` and no phrase for the pair, so this is a new sentence and is
  // pinned as one. ⛔ **It says *another agent* and never *somebody else***: a person can never be
  // either party — see {@link STANDINGS}' `elsewhere`, where that is proved from the one writer of
  // `work_given`.
  elsewhere: 'Waiting on another agent',
  // 🔴 **F036 · the family word, as `elsewhere`'s** — the rail row names WHO ({@link standingWord}).
  owes: 'Owes another agent an answer',
  // ⛔ **D-006 · DERIVED from the Work tab's table**, `background`'s rule: one phrase for one fact.
  stalled: capitalise(WORK_STATE_WORD.stalled),
  answered: capitalise(WORK_STATE_WORD.answered),
  // ⛔ **UI-004 · DERIVED from the one state's words**, `background`'s rule — a running turn is
  // *active* wherever an agent is drawn, and the pill only capitalises it.
  working: capitalise(agentStateWords({ is: 'active' })),
  // ⛔ **UI-008 · DERIVED from the one state's words**, `working`'s rule — a person's answer or
  // approval waiting is *needs you* wherever an agent is drawn (F051). ⚑ The *Waiting on you* page
  // keeps its name: it names a place, and this names a state.
  waiting: capitalise(NEEDS_YOU),
}

/** The design's pill tones, unchanged from the ones `SessionHeader` used to hold. */
export const STANDING_TONE: Record<Standing, string> = {
  unknown: '',
  idle: '',
  // ⛔ **Blank, and that is the honest hue rather than a gap** (258). `background` below is `live`
  // because work is genuinely in progress; nothing is in progress here, and painting a schedule the
  // same blue would claim a running machine for a conversation whose composer is free and whose
  // provider is doing nothing. ⚠️ It is not `waiting` either — nothing is waiting on anybody.
  // `250`'s own rule, applied to a colour: inventing a mark would be a design decision this dispatch
  // has no design behind, and the WORD is the fix. The mark for *later* is the bar above the
  // composer. ⚑ The two entries are adjacent on purpose — a reader meeting one should meet the
  // argument for the other in the same glance.
  scheduled: '',
  // Keep elsewhere uncolored: the person cannot settle this wait, and no local work is running. The other conversation has its own activity color; the word explains this conversation's state.
  elsewhere: '',
  // ⚑ **F036 · blank, `elsewhere`'s argument**: nothing runs here, and amber would say a person is
  // asked — another agent is waiting, not you.
  owes: '',
  // ⚑ **D-006 · blank, `elsewhere`'s argument**: nothing is in progress here, and amber would say a
  // person must act — the stall notice goes to the agent that gave the work.
  stalled: '',
  answered: '',
  // ⚠️ **`live`, the same blue the registry's own dot takes** (`BackgroundBar`'s `.bg-dot` is
  // `--accent`), because it means the same thing there: work is in progress. It is deliberately not
  // `waiting` — nothing is waiting on anybody — and deliberately not blank, which is what `idle`
  // wears and is the exact impression `250` existed to remove.
  background: 'live',
  working: 'live',
  waiting: 'waiting',
}
