import type { ConversationWait, HeldWork } from '../../../../shared/task-contracts'
import type { LivenessState, SessionStatus } from '../../../../shared/runtime-ipc'
import type { SessionPhase } from '../session-record'
import type { RoutedAway, TranscriptState } from '../transcript'
import type { Doing, Being, Needing, AgentFacets } from './facets'

/* ---------------------------------------------------------------------------
   What this app actually knows — the adapters
   ---------------------------------------------------------------------------

   ⚠️ Everything below maps REAL state onto the vocabularies above. Where no source exists, the
   facet is left ABSENT rather than guessed: an avatar is a claim about right now, and 035 already
   cost us one invented one. The gaps are named where they are, not hidden.
   --------------------------------------------------------------------------- */

export interface SessionFacetInput {
  /**
   * The renderer's own lifecycle: `opening` is the only source `starting` has. ⚑ **D-017b** —
   * `recorded` draws no process fact: nothing is doing anything in it here, and the plate says only
   * what the one state says.
   */
  phase: SessionPhase | null
  /** The host's word about the session. Never re-derived from a count (080). */
  status: SessionStatus | null
  activity: TranscriptState['activity']
  /** `control.streamingId !== null` — text is arriving right now. */
  streaming: boolean
  /** The host's word about the PROVIDER, which is what BEING is about. */
  liveness: LivenessState | null
  needing?: Needing
  /**
   * ⛔ **Is anything this session started still running outside the turn** (250).
   *
   * ⚠️ **Ask {@link somethingRunning} for it; do not compute it here.** The registry it reads carries
   * two facts — the rows it can name and the rows it was told about and cannot — and a caller that
   * checked only `running.length` would answer *"idle"* on the one payload the provider had already
   * said was short. One predicate, every consumer asks it (`223`).
   */
  detached?: boolean
  /**
   * ⛔ **Is anything scheduled** (258) — see {@link AgentFacets.scheduled}.
   *
   * ⚠️ **Ask `scheduleHeld` for it; do not compute it here.** It folds in the `dropped` count — a
   * level can name rows this app cannot list — and a caller that checked only `jobs.length` would
   * answer *"idle"* on the one payload the provider had already said was short.
   */
  scheduled?: boolean
  /**
   * ⛔ **The one wait this conversation is in** (636) — see {@link AgentFacets.waiting}.
   *
   * ⚠️ **Ask {@link theWaitIn} for it; do not compute it here.** It is the only place the three
   * absences of `whatEachConversationIsWaitingOn` are told apart, and a caller that read
   * `row?.waiting` itself would answer `undefined` for *the poll has not landed* and for *the
   * reading says nothing is outstanding* out of one expression — which is the collapse
   * {@link WaitReading} exists to refuse.
   */
  waiting?: ConversationWait
  /** ⚑ **D-006** — {@link AgentFacets.work}; ask `theWorkIn` for it, as {@link waiting} asks `theWaitIn`. */
  work?: HeldWork
  /**
   * ⚑ **D-017 · R19 — every card this conversation is parked on went to ANOTHER conversation**,
   * which owes its answer — ask {@link parkedOnAnotherAnswer}. ⚑ The agent is then doing nothing:
   * its DOING is `idle`, `636`'s honest face for a conversation another agent owes the next move,
   * and its state *waiting on an answer from <name>* — never *active*, as `main` says of a turn
   * parked on a card.
   */
  parkedOnAnotherAnswer?: boolean
  /** ⚑ **F036 · the eighth facet** — see {@link AgentFacets.owes}. */
  owes?: readonly [string, ...string[]]
}

/**
 * ⚑ **D-017b · nothing is doing anything in it here** — a conversation drawn from its ledger, or one
 * whose fold or provider has said it stopped. ⛔ A stop ends nothing, so this is never drawn as a
 * word or a ring of its own: the plate says `idle` and the one state says the rest. ⚑ A view drawn
 * from its ledger that the one list names draws the HOST's state instead (`facetsOfState`, as its
 * row does): its page is not the present, and another window may be working in it.
 *
 * ⚠️ **The channels land in either order, and both facets have to agree about it** — the fold's
 * `status` and the provider's `liveness` are published separately, so one predicate is asked by both.
 */
function nothingDoingHere(input: SessionFacetInput): boolean {
  return (
    input.phase === 'recorded' ||
    input.status === 'ended' ||
    input.status === 'errored' ||
    input.liveness === 'ended' ||
    input.liveness === 'errored'
  )
}

/** The activity phase this app publishes, and which DOING each one is. */
type ActivityPhase = NonNullable<TranscriptState['activity']>['phase']

/**
 * Which DOING an activity phase means — the map, so that the two readers of `activity` cannot
 * disagree about what a phase is.
 *
 * `waiting` is an activity phase but not a DOING: what it is waiting FOR is the NEEDING badge's
 * job, and a seventh face for it would say the same thing twice in two grammars.
 */
const DOING_OF_PHASE = {
  thinking: 'thinking',
  tool: 'tool',
  compacting: 'compacting',
  waiting: 'working',
} as const satisfies Record<ActivityPhase, Doing>

/**
 * What the agent is doing, from the fields that know.
 *
 * ⚠️ **`status` FRAMES and `activity` REFINES — this order is the whole of 099, and it is the third
 * time this app has got the same class of thing wrong.** The three incidents are one bug:
 *
 *  - **042** — idle while a workflow was still running. Fixed by making the persisted status a view
 *    of the turn table instead of a fourth opinion.
 *  - **089** — the pill said "running Bash" while the model was already replying. Fixed by putting
 *    `streaming` above `activity`, immediately below.
 *  - **099** — the plate said `working` at a quiet conversation while the top bar said `Idle`.
 *
 * Each time the loser was a fact with a defined END and the winner was one without. That is the
 * rule this function now states: **a fact that closes itself beats a fact that does not.**
 * `streaming` closes at `assistant_message`; `status` is derived from the turn table, which opens
 * and closes with a reason and is repaired on resume and at startup. `activity` is a fire-and-forget
 * notification with no ending of its own — the `turn` event clears the one that described that turn
 * and `user_turn` refuses to inherit one into the next, but between those two nothing does, so one
 * that arrives when no turn is open survives until the next prompt.
 *
 * Activity can arrive outside an open turn, including when a background child finishes. With no turn to clear it, a fire-and-forget activity value can remain indefinitely; it must not promote an idle conversation to busy.
 *
 * So `activity` can no longer PROMOTE an idle session to a busy one. It says what KIND of busy a
 * session the host already calls busy is. The direction that made 042 is measured shut rather than
 * argued shut: on the wire `status: working` lands *before* `user_turn`, which lands before the
 * first `activity` — 19:08:33.565 / .566 / .576, and the same order at every turn boundary in the
 * ledger — so there is no window in which `activity` is the fresher fact.
 *
 * ⚠️ **WHAT THIS COST, said plainly, because it was a real cost and review named it.** A background
 * sub-agent that was genuinely running read as `idle` on every surface, because the host was
 * genuinely not driving a turn. That is 042's ruling — *"idle means we are no longer driving a
 * turn"* — and it was deliberate, but it was not free.
 *
 * The alternative was believing `activity` again, and that is what put `working` on a conversation
 * that had been finished for a minute and a half. Between an answer that is briefly too quiet and
 * one that is indefinitely too loud, this took the first — and this comment then named the way out:
 * *"the honest way to remove the trade is a signal that says 'the provider is busy outside a turn',
 * which the app does not have and must not invent (035)."*
 *
 * ⚑ **123 built that signal, and nothing in this file had to change to read it.** `SessionMachine`
 * now derives `working` from the MAIN agent's content arriving with no turn open — a fact with a
 * measured ending (the burst's own `result`), unlike `activity`, which is why one may be latched on
 * and the other may not. So the `status` this function reads is already true while the main agent
 * works outside a turn (a notification turn, a backgrounded command waking it), `activity` is
 * allowed to refine it exactly as it refines a turn, and the four-minute silence 122 measured in
 * `sess_6b4380fa` reads as what it was.
 *
 * ⚠️ **The trade's own case is not that signal's** (D-040): a background sub-agent's content opens
 * no burst, so `status` stays `idle` and this function says `idle`, which is true of the agent; the
 * words say *running in the background* through the background level ({@link AgentFacets.detached},
 * 250, D-013). The trade above is gone either way; the ORDER that removed 099 is untouched, and
 * must stay — `activity` still refines and never promotes.
 *
 * Give `streaming` priority over both activity and status. Tool activity may lag behind an arriving reply, and text can continue after a turn-completed event; the current delta is the freshest evidence of replying.
 *
 * ⚠️ **This is the ONLY answer to "what is it doing right now" in the app** (089). The activity pill
 * used to read `activity.phase` itself and therefore said "running Bash" into the middle of the
 * reply — the same fact, derived twice, disagreeing. The pill now renders {@link activityLine},
 * and the two WORD surfaces render {@link standingOf}, so there is one rule and one place to fix it.
 *
 * ⚑ **`575` widened who can FEED it and did not add a second one.** Until then `activity` and
 * `streaming` existed only inside the window streaming that one conversation, so every list passed
 * them empty; `WhatIsBeingDone` carries both for every conversation the host is running, and
 * `whatAPlateCanDraw` hands them here. ⛔ **That read composes no word of its own** — it has no
 * `Doing`, no map and no function that returns one — precisely so this sentence stays true.
 */
export function sessionDoing(input: SessionFacetInput): Doing {
  if (nothingDoingHere(input)) return 'idle'
  if (input.streaming) return 'replying'
  // ⚑ **D-017 · R19 — parked on a card another conversation answers**: the agent is doing nothing
  // (see {@link SessionFacetInput.parkedOnAnotherAnswer}).
  if (input.status === 'waiting_permission' && input.parkedOnAnotherAnswer === true) return 'idle'
  // The host's word about whether a turn is being driven at all. Below this line the session is
  // busy, and `activity` is allowed to say what kind of busy.
  if (input.status === 'working' || input.status === 'waiting_permission') {
    const refined = input.activity ? DOING_OF_PHASE[input.activity.phase] : undefined
    return refined ?? 'working'
  }
  if (input.status === 'idle') return 'idle'
  // No word from the host, so no claim — 081's faceless ring rather than a confident face (099 §3).
  return 'unknown'
}

/**
 * ⚑ **D-017 · R19 — is every card this conversation waits on one another conversation answers** —
 * the cards {@link forAPerson} leaves are none, and one went elsewhere.
 */
export function parkedOnAnotherAnswer(
  yours: { readonly permissions: number; readonly questions: number },
  routedAway: RoutedAway | undefined,
): boolean {
  return routedAway !== undefined && yours.permissions === 0 && yours.questions === 0
}

/**
 * The pill's word, per DOING.
 *
 * Deliberately NOT {@link DOING_WORD}, and the difference is register rather than meaning:
 * `DOING_WORD` writes the subject of a screen-reader sentence (*"claude — using a tool"*), while
 * this is a two-word uppercase label that a tool name is appended to (*"RUNNING BASH"*). Same
 * vocabulary, same source, two voices — which is why the map is keyed by `Doing` and not by phase.
 */
const PILL_WORD = {
  working: 'working',
  thinking: 'thinking',
  tool: 'running',
  compacting: 'compacting context',
  replying: 'replying',
} as const satisfies Record<Exclude<Doing, 'idle' | 'unknown'>, string>

/**
 * Blue is running, amber is waiting on something — the pill's only two tones.
 *
 * ⚠️ **`compacting` is amber, and it is amber because it always was.** The map this replaced keyed
 * tone by activity phase and gave `compacting` the waiting colour: the context window is being
 * rewritten and the conversation cannot take a turn until it is done, which is a wait even though
 * work is happening. Re-deriving the tone from the DOING alone quietly turned it blue — a colour
 * change nobody asked for, smuggled in under a refactor. Found in review.
 */
const PILL_TONE = {
  working: 'live',
  thinking: 'live',
  tool: 'live',
  compacting: 'waiting',
  replying: 'live',
} as const satisfies Record<Exclude<Doing, 'idle' | 'unknown'>, 'live' | 'waiting'>

export interface ActivityLine {
  doing: Exclude<Doing, 'idle' | 'unknown'>
  word: string
  /** The tool's name, when a tool is what is running. Absent otherwise. */
  detail?: string
  /** Blue is running, amber is waiting on something. The pill's only two tones. */
  tone: 'live' | 'waiting'
}

/**
 * What the pill above the composer says (027), from the same input the plate is drawn from (089).
 *
 * It returns `null` in **two** cases, and both are removals rather than additions — this can never
 * put a pill on screen where there was not one before:
 *
 *  1. **No activity at all.** The pill states one thing about now; with nothing to state it is
 *     absent, exactly as it always has been. A session that is merely `working` with no phase
 *     published gets no pill, because "working" is what the plate is for.
 *  2. **The session is over, or we do not know it.** `activity` is cleared at turn end, but a
 *     session that died mid-turn never got a `turn` event to clear it — so the field outlives the
 *     conversation, and the old pill went on pulsing "running Bash" at a dead session. `sessionDoing`
 *     already knows better; asking it is what fixes that too.
 */
export function activityLine(input: SessionFacetInput): ActivityLine | null {
  const activity = input.activity
  if (!activity) return null
  const doing = sessionDoing(input)
  if (doing === 'idle' || doing === 'unknown') return null
  // ⚠️ **The detail belongs to the phase that produced it, and dies with it.** `detail` is the tool's
  // name, written beside `phase: 'tool'`; once the doing has moved on (to `replying`, most often)
  // the name is a fact about a finished call, and appending it would put the lie back one word to
  // the right — "REPLYING BASH".
  const current = DOING_OF_PHASE[activity.phase] === doing
  const waiting = current && activity.phase === 'waiting'
  return {
    doing,
    // `waiting` reads "waiting", not "working": the phase exists for Claude's `requesting` status,
    // which means a request is in flight and the model has not begun. "Working" would claim activity
    // that has not started — and the amber dot beside it already says we are waiting on something.
    word: waiting ? 'waiting' : PILL_WORD[doing],
    ...(current && activity.detail !== undefined ? { detail: activity.detail } : {}),
    tone: waiting ? 'waiting' : PILL_TONE[doing],
  }
}

/**
 * 🔴 **{@link ActivityLine} as a person reads it** — *thinking*, *running Bash* — or `''` for no
 * line at all (588).
 *
 * ⛔ **It lived inside `ActivityPill.vue` and a SECOND surface now draws this**, which is `169` §1
 * exactly: two components composing one sentence are two sentences free to disagree. ⚠️ That file's
 * own docblock is the rule being obeyed — *"There is now one rule, `activityLine` in
 * `lib/agent-state.ts`, feeding both… Do not re-derive anything in this file"* — and a template
 * interpolation is a derivation the day somebody changes the separator.
 *
 * ⚑ **The separator is a SPACE and it has to be written, not implied.** A Vue template that puts
 * the detail in a `<template v-if>` beside the word loses the whitespace between them to the
 * compiler's own condensing — measured, and it drew `runningBash`.
 */
export function activityWords(line: ActivityLine | null): string {
  if (line === null) return ''
  return line.detail === undefined ? line.word : `${line.word} ${line.detail}`
}

/**
 * What the agent IS.
 *
 * ⚠️ **`closing` is OUR statement, not the provider's** (089, and 064's principle exactly). The
 * host does observe this window — `SlotPhase` in `runtime-host.ts` goes `starting → live → closing`
 * — but that field is internal to the slot registration race and is on no wire (the reopen lists
 * carry the host's own `closing` since `716`, and a row there says so since `725`; this plate still
 * reads the phase this window wrote): `LivenessState` is
 * `live | silent | ended | errored`, so nothing the provider tells us can ever say "closing". The
 * source that IS available costs nothing, because the renderer asked for the close itself: the
 * moment `close()` is sent, this app knows a fact about the session that no channel is going to
 * confirm until the ending lands. 064 already settled that this is ours to state — waiting for the
 * provider to announce itself is what leaves a surface stale — so `session-store.close()` writes
 * `phase: 'closing'` before it awaits, and this reads it.
 *
 * It sits BELOW the stopped check on purpose: once the stop has landed, "closing" is the older and
 * weaker fact.
 */
export function sessionBeing(input: SessionFacetInput): Being | undefined {
  if (input.phase === 'opening') return 'starting'
  // ⚠️ **Stopped first, and by the SAME predicate `sessionDoing` uses** — so a fold that has
  // recorded a stop never draws a live line while the liveness channel catches up. ⚑ **D-017b · and
  // it draws NO line**: whether anything runs is not the plate's to say (`05` rule 5).
  if (nothingDoingHere(input)) return undefined
  // Not over, and on its way out. Above `liveness`, which still says `live` for the whole teardown.
  //
  // ⚠️ **This does shadow `silent`, and that is the intended order** (089 review). A provider that
  // goes quiet while it is being torn down has not gone wrong — quiet is what teardown looks like —
  // so the clock badge `silent` would raise is an alarm about the expected. `closing` is the more
  // specific fact and the one that explains the silence.
  if (input.phase === 'closing') return 'closing'
  // Not over: the provider's own state is what this facet is about, and it is the host's word rather
  // than a second reading of ours (080's ruling about the status pill, other axis) — ⚑ **D-017b · but
  // only where it is a condition**: `silent`, a turn that has gone quiet. ⛔ `live` draws nothing,
  // because a plate that said it would tell a conversation this window runs from one drawn from its
  // ledger by whether a provider process runs here — the fact `05` rule 5 keeps off every surface.
  if (input.liveness === 'silent') return 'silent'
  // Running with nothing to say, or no liveness yet: no underline is drawn.
  return undefined
}

export function sessionFacets(input: SessionFacetInput): AgentFacets {
  const being = sessionBeing(input)
  return {
    doing: sessionDoing(input),
    ...(being ? { being } : {}),
    ...(input.needing ? { needing: input.needing } : {}),
    // Absent rather than `false`, exactly as the three above are: an absent facet is simply absent
    // from the object and from the sentence, which is what {@link accessibleName} is written around.
    ...(input.detached ? { detached: true } : {}),
    // The fifth, absent rather than `false` for the reason the four above are (258).
    ...(input.scheduled ? { scheduled: true } : {}),
    // ⛔ **The sixth, absent rather than `null`, for the five above's reason and one of its own**
    // (636): `null` here would be a THIRD spelling of an absence {@link WaitReading} has already
    // told apart, and the only one of the three this object can carry is *nothing was read*.
    ...(input.waiting ? { waiting: input.waiting } : {}),
    ...(input.work ? { work: input.work } : {}),
    ...(input.owes ? { owes: input.owes } : {}),
  }
}
