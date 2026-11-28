import type { ConversationWait, HeldWork } from '../../../shared/task-contracts'
import type { AgentState } from '../../../shared/agent-state-contracts'
import type { WorkflowAgent } from '../../../shared/runtime-ipc'
// Shared state owns precedence and words; this module supplies rendering facets.
import { scheduleHeld, somethingRunning } from '../../../shared/agent-state'
// Use the work table's wording rather than a second copy of its labels.
import { WORK_STATE_WORD } from './work-report'
import type { SessionRecord } from './session-record'
import type { RoutedAway, SubAgentCard, WorkflowRunCard } from './transcript'
import {
  type Needing,
  type AgentFacets,
  DOING_WORD,
  BEING_WORD,
  NEEDS_YOU,
  NEEDING_WORD,
  summonsAttention,
  needingFor,
} from './agent-state-parts/facets'
import { waitSummonsAPerson, standingOf, standingWord } from './agent-state-parts/standing'
import { parkedOnAnotherAnswer, sessionFacets } from './agent-state-parts/session-facets'

export { stateForRecord } from './record-state'
export {
  DOINGS,
  BEINGS,
  NEEDINGS,
  DOING_WORD,
  BEING_WORD,
  NEEDS_YOU,
  NEEDING_WORD,
  NEEDING_NOUN,
  summonsAttention,
  needingFor,
} from './agent-state-parts/facets'
export type { Doing, Being, Needing, RailSays, AgentFacets } from './agent-state-parts/facets'
export {
  BEING_TOKEN,
  NEEDING_TOKEN,
  NEEDING_GLYPH,
  UNKNOWN_TOKEN,
  beingCondition,
  underlineFor,
  SIZES,
  PLATE_FLOOR,
  platePx,
  isDotOnly,
  needsMarkOf,
  priorityDotToken,
} from './agent-state-parts/plate'
export type { SizeName } from './agent-state-parts/plate'
export {
  STANDINGS,
  waitSummonsAPerson,
  standingOf,
  workLeftBehind,
  standingWord,
  plateWord,
  STANDING_LABEL,
  STANDING_TONE,
} from './agent-state-parts/standing'
export type { Standing } from './agent-state-parts/standing'
export {
  sessionDoing,
  parkedOnAnotherAnswer,
  activityLine,
  activityWords,
  sessionBeing,
  sessionFacets,
} from './agent-state-parts/session-facets'
export type { SessionFacetInput, ActivityLine } from './agent-state-parts/session-facets'

/**
 * Pure rendering rules for an agent: doing artwork, being underline and needing badge.
 * Keep their vocabulary, priority and accessible wording together so tests can drive
 * the same rules as components. Canonical state is selected before these projections.
 * StateBadge describes a document's lifecycle and outcome, not an agent's activity.
 */

/* ---------------------------------------------------------------------------
   The accessible name
   --------------------------------------------------------------------------- */

export interface AccessibleNameInput extends AgentFacets {
  /** The subject of the sentence. Renames the agent; never re-hues it (mirrors StateBadge). */
  label?: string
  /** Counted by whoever owns the clock — this file never counts (082 hazard 1). */
  silentSeconds?: number
}

/**
 * `{label} — {doing}{, being (silentSeconds)}{, needing}`, e.g.
 * *"claude — thinking, silent 40s, needs you (permission)"*.
 *
 * Words, never glyphs: a screen reader cannot read a lock, and "the badge is amber" is not a fact
 * about the session. An absent facet is simply absent from the sentence rather than said to be
 * absent — "no permission needed" is noise on every row that never needed one.
 */
export function accessibleName(input: AccessibleNameInput): string {
  const parts = [DOING_WORD[input.doing ?? 'unknown']]
  if (input.being) {
    parts.push(
      input.being === 'silent' && input.silentSeconds !== undefined
        ? `silent ${input.silentSeconds}s`
        : BEING_WORD[input.being],
    )
  }
  // ⛔ **A screen reader gets the fourth facet too, and it has to** (250). The sighted reading of
  // this state is the registry above the composer — a list, with a button — and a sentence that
  // stopped at *"claude — idle, live"* would leave the one person who cannot see that list with the
  // exact impression this dispatch exists to remove. Words, never a glyph, like everything else here.
  //
  // ⚠️ **After BEING and before NEEDING**, which is the order of the facets themselves rather than
  // an aesthetic: it is a statement about the session, and the ask — when there is one — is last
  // because it is what the listener has to act on.
  if (input.detached) parts.push('work still running')
  // ⛔ **And the fifth, for the identical reason** (258). The sighted reading of this state is the
  // schedule bar above the composer; a sentence that stopped short would leave the one person who
  // cannot see that bar being told a conversation is idle when it is going to wake at 2 a.m.
  //
  // ⚠️ **Deliberately not *"scheduled"* alone, which is the word the pill has room for.** A listener
  // hearing *"claude — idle, live, scheduled"* has been told an adjective with no subject; this says
  // what the fact is about. Same rule as `NEEDING_WORD`, whose values are phrases for the same
  // reason.
  if (input.scheduled) parts.push('work scheduled')
  // 🔴 **And the sixth, for the fourth and fifth's reason exactly** (636). ⛔ The sighted reading
  // of this state is the pill and the word under the plate; a sentence that stopped at *"brobot —
  // idle, live"* would leave the one person who cannot see either being told a conversation is
  // idle while another agent is working for it — which is `HO-095` §5.1 with the screen off.
  //
  // ⚠️ **`WORK_STATE_WORD` and not a phrase of its own**, like everything else here: it is already
  // the app's sentence for this fact, it is already a phrase rather than an adjective (*"waiting
  // on a worker"*, not *"elsewhere"*), and `NEEDING_WORD`'s values are phrases for the same
  // reason.
  //
  // ⛔ **Skipped for `waiting-on-a-person` when a NEEDING is already being said**, because the
  // needing below is the SAME fact stated more specifically — *"needs you (permission)"* names the
  // card; *"needs you"* again would be the app saying it twice in one sentence. ⚑ With no needing
  // it is said, and that is `621` F2's case: the question was routed to a person and this
  // transcript draws no card for it.
  //
  // 🔴 **UI-008 · a person's wait is said in the one state's word** (F051), as the plate's word
  // says it — *needs you*, not the Work tab's *waiting on a person*, which words the PIECE.
  if (
    input.waiting !== undefined &&
    !(waitSummonsAPerson(input.waiting) && summonsAttention(input.needing))
  ) {
    parts.push(waitSummonsAPerson(input.waiting) ? NEEDS_YOU : WORK_STATE_WORD[input.waiting])
  }
  // ⚑ **F036 · and the eighth** — another agent waits on this one's answer.
  // ⚠️ The short phrase, `waiting`'s rule: the row's own word beside the plate names WHO.
  if (input.owes !== undefined) parts.push('owes another agent an answer')
  // ⚑ **D-006 · the idle plate's word about the work it holds**, and only on an idle plate.
  const standing = standingOf(input)
  if (standing === 'stalled' || standing === 'answered') parts.push(standingWord(input))
  if (input.needing) parts.push(NEEDING_WORD[input.needing])
  return `${input.label ?? 'agent'} — ${parts.join(', ')}`
}

/** Activity artwork may refine an active state, but cannot choose a different state family. */
export function facetsForRecord(
  record: Pick<SessionRecord, 'agentState'>,
  local: AgentFacets,
): AgentFacets {
  if (record.agentState === undefined) return local
  const being = local.being === undefined ? {} : { being: local.being }
  if (record.agentState === null) return { ...being, doing: 'unknown' }
  const state = record.agentState
  const shown = facetsOfState(state, state.is === 'needs-you' ? local.needing : undefined)
  return {
    ...being,
    ...shown,
    ...(local.work === undefined ? {} : { work: local.work }),
    ...(state.is === 'active' &&
    local.doing !== undefined &&
    local.doing !== 'idle' &&
    local.doing !== 'unknown'
      ? { doing: local.doing }
      : {}),
    ...(local.needing === 'plan' ? { needing: local.needing } : {}),
  }
}

/**
 * ⚑ **D-017 · R19 — the cards a PERSON owes an answer to**: every card waiting here but those this
 * app routed to another conversation ({@link TranscriptState.routedAway}), which that one answers.
 */
export function forAPerson(
  waiting: { readonly permissions: number; readonly questions: number },
  routedAway: RoutedAway | undefined,
): { permissions: number; questions: number } {
  return {
    permissions: waiting.permissions - (routedAway?.permissions ?? 0),
    questions: waiting.questions - (routedAway?.questions ?? 0),
  }
}

/**
 * ⛔ **What a whole conversation's plate and word are drawn from — ONE derivation** (082, 099;
 * lifted out of `SideRail.vue` by 205).
 *
 * ⚑ **It moved here the moment a second surface needed it.** 205's attention queue describes the
 * same conversations the rail does, and a copy of these nine lines two components apart is exactly
 * the second derivation 099 spent a dispatch removing — the rail said `idle` while the pane said
 * `working` about one session. One function, two callers, no way to disagree.
 *
 * The original note, kept because it is still the reason the rail draws a plate at all:
 *
 * ⚠️ **The generic chat glyph is gone from these rows and this is what replaced it.** Every open
 * conversation showed the same `#i-chat`, which said "a conversation" — something the section
 * heading already said — while the one thing that differs between two rows, what each agent is
 * doing, was a word in 9.5px grey at the end of a line that ellipsizes. The plate carries it at a
 * glance and the word stays where it was, so nothing that reads this row's text changes.
 *
 * Read from CONTROL because the rail describes conversations that are mostly not the one on screen
 * (064).
 */
export function recordFacets(
  record: SessionRecord,
  /**
   * 🔴 **636 · the one fact this record CANNOT hold, handed in** — see {@link AgentFacets.waiting}.
   *
   * ⛔ **Optional, and an omitted argument means *nothing was read*, never *nothing is
   * outstanding*.** ⚑ That is what lets a caller with no poll behind it — `RuntimeScreen`'s
   * attention queue is one — keep calling this with one argument and keep getting exactly the
   * answer it got before, rather than a widened one it never asked for
   * (`an-entitlement-widening-must-be-opt-in-at-the-call-site`, on a derivation).
   *
   * ⚠️ **Narrowed by {@link theWaitIn} before it arrives**, because the three absences may only be
   * collapsed in one place.
   */
  waiting?: ConversationWait,
  /** ⚑ **D-006** — `theWorkIn` of the same reading `waiting` is read from; optional for the same reason. */
  work?: HeldWork,
  /** ⚑ **F036** — who waits on its answer (`whoItOwesIn`); optional for the same reason. */
  owes?: readonly [string, ...string[]],
): AgentFacets {
  // ⚠️ **THE SAME FUNCTION THE PANE CALLS, ON THE SAME NUMBERS** (099). This used to scan the
  // transcript with `pendingKind`, gated on `status === 'waiting_permission'` so it did not walk
  // every item on every render — and that gate is what made the rail's answer a SECOND derivation.
  // It was measurably behind: across every permission this app has recorded, 33 of 33, the CARD
  // arrives BEFORE the status event, so the gate was shut for exactly the window in which the
  // answer had already changed.
  //
  // ⚠️ **Widening the gate was the wrong fix and review caught it.** Gating on `requestItems`
  // instead made the answer right and made the rail depend on `state.items`, which every streaming
  // delta mutates — so the whole rail re-rendered several times a second for any conversation that
  // had ever asked one permission, forever, since nothing prunes that map. Correct and expensive is
  // not better than wrong and cheap; it is a different bug.
  //
  // `control.pending` is the fold's own count, recomputed only when a request changes state. Reading
  // it is O(1), touches nothing a delta writes, and is the identical input `ConversationPane` gives
  // `needingFor` — so the rail and the pane cannot answer differently, which is the whole task.
  // ⚑ **D-017 · R19 — less the cards routed to another conversation** ({@link forAPerson}), which
  // that one answers: the pane subtracts the same count.
  const yours = forAPerson(record.control.pending, record.control.routedAway)
  const needing = needingFor({
    permissions: yours.permissions,
    questions: yours.questions,
    planNeedsGoAhead: record.meta?.planNeedsGoAhead ?? false,
  })
  return facetsForRecord(
    record,
    sessionFacets({
      phase: record.phase,
      status: record.control.status,
      activity: record.control.activity,
      streaming: record.control.streamingId !== null,
      liveness: record.meta?.liveness.state ?? null,
      ...(needing ? { needing } : {}),
      parkedOnAnotherAnswer: parkedOnAnotherAnswer(yours, record.control.routedAway),
      // ⛔ **From CONTROL, like every other field here, and that is what makes the RAIL able to say it**
      // (250, on 064). The registry lands on whichever projection folded the event, and `acceptEvent`
      // folds into `control` on both of its branches — so a conversation the reader is not looking at,
      // or has scrolled back inside, still knows what it left running. A rail that read `transcript`
      // would go quiet about every conversation but one, which is the class of bug 064 exists for.
      //
      // ⚑ It is also O(1): two number reads on a field only a level payload writes, so this stays off
      // the streaming hot path exactly as `control.pending` does (203).
      detached: somethingRunning(record.control.background),
      // ⛔ **The fifth, from CONTROL like every other field here — and that is what lets the RAIL say
      // it** (258, on 064). A schedule is republished only at turn END, so a conversation the reader
      // is not looking at may hold a level nothing will restate for minutes; reading `transcript`
      // would go quiet about every conversation but one, which is the class of bug 064 exists for.
      //
      // ⚑ O(1): a length and a count on a field only a level payload writes, so this stays off the
      // streaming hot path exactly as `control.pending` does (203).
      scheduled: scheduleHeld(record.control.schedule),
      // ⛔ **The sixth, and the ONLY one on this list that is not read off `record`** (636) — which
      // is the whole reason it is a parameter. ⚑ `control` is this window's fold of THIS
      // conversation's ledger, and a child's `work_replied` is written into the CHILD's ledger, so
      // `RuntimeScreen`'s own note holds: *"the conversation that gave the work is told nothing at
      // all when the work moves."* ⚠️ No fold and no push can produce it; only a read can.
      // ⚑ **D-017 · R19 — the HOST's verdict on who owes it the next move rides here** (`theWaitIn`):
      // a person's (*needs you*), another conversation's answer, or ⚑ D-036 the reply to work it gave
      // out — never this record's own reading.
      ...(waiting ? { waiting } : {}),
      ...(work ? { work } : {}),
      ...(owes ? { owes } : {}),
    }),
  )
}

/**
 * ⚑ **D-017b · the plate of a conversation this window is not fed** — the one state the host says of
 * it (`ResumableSessionInfo.state`), as the facets a plate draws. ⛔ **Nothing is added**: whose answer
 * it waits on, who holds the work it gave out and what runs in its background travel on the state
 * and are worded from it ({@link agentStateWords}); the plate only takes the arm, so it cannot say
 * a second thing.
 */
export function facetsOfState(state: AgentState, needs?: Needing): AgentFacets {
  switch (state.is) {
    // The state says it needs a person and not for what: a caller that knows the kind gives it,
    // and without one no kind is claimed. The plate marks the wait on a person either way.
    case 'needs-you':
      return {
        doing: 'idle',
        waiting: 'waiting-on-a-person',
        ...(needs === undefined ? {} : { needing: needs }),
      }
    case 'active':
      return { doing: 'working' }
    case 'waiting-on-an-answer':
      return { doing: 'idle', waiting: 'waiting-on-an-answer' }
    // ⚑ **F036** — an idle plate whose eighth facet says who waits on its answer.
    case 'owes-an-answer':
      return { doing: 'idle', owes: state.to }
    case 'in-the-background':
      return { doing: 'idle', detached: true }
    case 'scheduled':
      return { doing: 'idle', scheduled: true }
    case 'waiting-on-a-worker':
      return { doing: 'idle', waiting: 'waiting-on-a-worker' }
    case 'idle':
      return { doing: 'idle' }
  }
}

/**
 * A **workflow agent's** facets (108, designed in 107) — the same six words, a different container.
 *
 * ⚠️ **This exists instead of routing workflow agents through {@link subAgentFacets}, and the reason
 * is a measurement rather than a preference.** That function collapses everything non-running and
 * non-ended to `{doing:'unknown'}`: it has no `queued`, and it cannot see an `attempt`. Those are
 * exactly the two facts a workflow carries and a sub-agent does not — a fan-out wider than the
 * concurrency cap leaves agents holding a queue slot, and a retry is a second try rather than a new
 * agent. 107: *"the two facts `subAgentFacets` would flatten."*
 *
 * ⚠️ **Every value it returns is an existing 081 facet. No new vocabulary.** A person who has learned
 * to read a sub-agent's live/ended/errored reads a workflow agent's identically, which is the other
 * half of the ruling — same plate and words, different shape.
 *
 * ⚠️ **There is deliberately NO `needing` parameter, and its absence is the honest reading of 107
 * §6** (108 review). An earlier version took one, no call site ever passed it, and the component's
 * own comment described an amber badge that could not appear — which is precisely the "an unwired
 * control must not be hinted at" rule 106 was caught by. The wire carries nothing linking a
 * permission to a workflow AGENT: `permission_request` has no `agentId` and no `task_id`, in any of
 * the measured payloads. So the ruling still holds, by a different route — a workflow agent's
 * permission IS a real question and DOES count, because it arrives as an ordinary
 * `permission_request` card and is counted by the same code as every other one, with no special
 * case anywhere. What does not exist is a badge on the row, and nothing pretends otherwise.
 *
 * ⚠️ **`run` is the SECOND argument because `state` alone is not enough to answer the question**
 * (118, from 117 §2). See {@link frozenInsideAnEndedRun}. It is required rather than optional so
 * that a call site cannot forget it and quietly get the old, wrong answer back.
 */
export function workflowAgentFacets(
  agent: Pick<WorkflowAgent, 'state' | 'lastTool'>,
  run: Pick<WorkflowRunCard, 'running'>,
): AgentFacets {
  switch (agent.state) {
    // Waiting for a slot: no face, and a dotted underline saying it has not begun. `unstarted` is
    // 081's own word for exactly this and it did not need a new one.
    //
    // ⚠️ Deliberately NOT corrected when the run is over: an agent that never got a slot never
    // started and now never will, so "not started" is not a stale claim about now — it is the
    // permanent truth about that row, and it is the same sentence before and after the ending.
    case 'queued':
      return { doing: 'unknown', being: 'unstarted' }
    case 'running':
      if (workflowAgentStopped(agent, run)) return { doing: 'unknown' }
      return { doing: agent.lastTool ? 'tool' : 'working', being: 'live' }
    case 'done':
      return { doing: 'idle', being: 'ended' }
    case 'failed':
      return { doing: 'idle', being: 'errored' }
    // A state the provider sent and we could not read. The faceless ring says so, and — exactly as
    // in {@link subAgentFacets} — the absent underline says we were not told how it is going. It is
    // never rounded to `running`, which would be a claim, or to `done`, which would be a worse one.
    default:
      return { doing: 'unknown' }
  }
}

/**
 * **An agent still holding `running` inside a run that is OVER** (118, from 117 §2).
 *
 * ⛔ **Exported, because the plate is not the only thing on the row.** The first version of this
 * corrected the avatar and left the words: review found a killed run rendering `judge ·
 * StructuredOutput · running` beside a faceless ring whose accessible name said *state unknown* —
 * two answers in one row, which is the defect restated rather than fixed. The status word, the tool
 * chip, the row's `data-state` and the head's tally all ask this same function now.
 *
 * 117 measured the real case rather than imagining it: a `Workflow` the provider KILLED when the
 * model stopped talking — `"status":"killed"`, `error: "Workflow aborted"`, `result: null`, and no
 * terminal notification ever sent — leaves the run's last frame saying its Judge agent is
 * `running`. The run's own head settles (`stopOpenToolCalls` sets `running:false, unfinished:true`),
 * and until this the row underneath it went on saying **working · live** forever, inside a tree
 * whose header already said the run was over. Two answers to one question, in one card.
 *
 * ⚑ **The precedent was already in this repo, one surface over.** `stopRunningSubAgents` closes
 * every sub-agent card when the turn that dispatched it ends (but, since 695, one whose agent the
 * provider still lists in the background level), and the live smoke's step 17 enforces
 * it in as many words: *"one still `running` at the end is the spinning card this task exists to
 * prevent."* The sub-agent card had that rule; the workflow tree did not.
 *
 * ## What it says instead, and why it is not `done`
 *
 * `{doing:'unknown'}` — the faceless ring, and NO underline. It is 039's vocabulary and not a
 * fabricated outcome: *the provider stopped saying*. The three wrong answers this deliberately
 * refuses are worth naming, because each is a smaller lie than the one before:
 *
 *  - **`live`** — what it said until now. False about NOW, which is the only tense a face has.
 *  - **`ended`** — a claim the agent finished. Nobody told us that; the run was killed mid-flight.
 *  - **`errored`** — a claim it failed. Worse still: an outcome, invented, on a row that has none.
 *
 * ⛔ **And never amber** (108). A finished run may not spend the attention channel, and `needing`
 * is unreachable from this function by construction — there is no parameter that could carry one.
 *
 * ⚠️ **This is a DERIVATION and the agent's own `state` is left alone.** 039's rule is that a
 * provider's word is read, never rewritten; overwriting `state` to `unknown` in the fold would
 * destroy the one fact that says what the run was doing when it was killed. The run's terminal
 * status is known and sits in the same card, so the row can be drawn honestly without touching it.
 *
 * ⚠️ **`running: false` and not `unfinished`, deliberately.** 074 separates *"it ended"* from *"we
 * stopped watching"*, and this row needs neither: both mean **nothing more has arrived**, which is
 * the only premise its `live` ever rested on. Keying on `unfinished` would leave the row lying for
 * every run that ended properly with an agent still marked `running`.
 *
 * ⚠️ **And "nothing more has arrived" is not "nothing more will arrive"** — an earlier version of
 * this comment said the second, and the fold measured it false. `stopOpenToolCalls` settles an open
 * run at every boundary that ends the thing running it, *including an ordinary turn end*, while a
 * dynamic workflow legitimately outlives its turn — so between that turn ending and the run's next
 * progress frame, a genuinely working agent reads `unknown` here and returns to `working · live`
 * when the frame lands. ⚑ **That is the honest reading and not a regression**: in exactly that
 * window the run's own head already says *did not finish*, so the row now AGREES with the header
 * above it. Before this change the head said one thing and every row under it said the other.
 * Telling a killed run from a live-but-unwatched one is 074's open question, and it is not this.
 */
export function workflowAgentStopped(
  agent: Pick<WorkflowAgent, 'state'>,
  run: Pick<WorkflowRunCard, 'running'>,
): boolean {
  return agent.state === 'running' && !run.running
}

/**
 * A whole **workflow run**'s facets, for the one row it gets in the drawer's Open tab (108).
 *
 * ⚠️ **`needing` is deliberately impossible here**, and it is 107 §6's whole ruling in one signature.
 * A running workflow is *happening*, not *waiting on you*: it may not badge the drawer toggle, dot
 * the Open tab or raise the attention bar. Giving this function no way to express one means the rule
 * cannot be broken by a caller passing a flag — the only amber on this surface comes from
 * {@link workflowAgentFacets}, where a real question is being asked.
 */
export function workflowRunFacets(run: {
  running: boolean
  outcome?: 'completed' | 'failed' | 'unknown'
}): AgentFacets {
  if (run.running) return { doing: 'working', being: 'live' }
  switch (run.outcome) {
    case 'completed':
      return { doing: 'idle', being: 'ended' }
    case 'failed':
      return { doing: 'idle', being: 'errored' }
    // `unknown` (an ending we could not read) and absent (we stopped watching, 074) are both "over,
    // and we cannot say how" — the faceless ring with no underline, which is the same sentence
    // {@link subAgentFacets} reserves for an unreported ending.
    default:
      return { doing: 'unknown' }
  }
}

/**
 * A sub-agent's facets, from its card (029/035).
 *
 * ⚠️ **`unreported` becomes `unknown` with NO underline, and that is the whole point of both.** A
 * sub-agent whose ending we were never told about is not "completed" and not "interrupted"; the
 * faceless ring says we do not know, and the missing underline says we were not told how it ended.
 * The written word beside it still distinguishes all five outcomes.
 *
 * ⚠️ **It needs no second argument, unlike {@link workflowAgentFacets}, and the asymmetry is real
 * rather than an oversight** (118). `running` on a card is corrected in the FOLD —
 * `stopRunningSubAgents` walks every card at every depth when the turn ends, sparing only an agent
 * the background level still lists (695) — so by the time this
 * function sees one, "still running" has already been reconciled against the turn that dispatched
 * it. A workflow agent's `state` is the provider's own word inside a frame, and nothing sweeps it.
 */
export function subAgentFacets(
  card: Pick<SubAgentCard, 'running' | 'outcome' | 'lastTool'>,
): AgentFacets {
  if (card.running) return { doing: card.lastTool ? 'tool' : 'working', being: 'live' }
  switch (card.outcome) {
    case 'completed':
      return { doing: 'idle', being: 'ended' }
    case 'failed':
      return { doing: 'idle', being: 'errored' }
    // Over, and not cleanly — but `interrupted` is a transcript mark rather than a face (081), so
    // the underline says "over" and the row's own word says how.
    case 'interrupted':
      return { doing: 'idle', being: 'ended' }
    default:
      return { doing: 'unknown' }
  }
}
