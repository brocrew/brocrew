import type { ConversationWait, HeldWork } from '../../../../shared/task-contracts'
import { agentStateWords } from '../../../../shared/agent-state'

/* ---------------------------------------------------------------------------
   The three vocabularies
   --------------------------------------------------------------------------- */

/** What the agent is DOING — the illustrated avatar. */
export const DOINGS = [
  'idle',
  'working',
  'thinking',
  'tool',
  'compacting',
  'replying',
  /**
   * The honest seventh. A faceless dashed ring, never one of the six — showing a face would claim
   * a DOING we do not have (029/030/035/065). It is what an ABSENT `doing` renders as.
   */
  'unknown',
] as const

export type Doing = (typeof DOINGS)[number]

/** What the agent IS — one value at a time, drawn as the underline beneath the plate. */
export const BEINGS = [
  'unstarted',
  'starting',
  'live',
  'silent',
  'closing',
  'ended',
  'errored',
] as const

export type Being = (typeof BEINGS)[number]

/**
 * What the agent NEEDS FROM YOU — the top-right badge, and the only facet that can demand.
 *
 * ⚑ The exhaustive `Record`s below are what make a member with nothing to draw a compile error
 * rather than a blank badge. ⚠️ **This said *three* until `577` added a fourth**
 * ({@link NEEDING_NOUN}); the number is gone rather than bumped, because a count in prose that
 * nothing checks goes false the next time somebody adds one.
 */
export const NEEDINGS = ['permission', 'question', 'plan'] as const

export type Needing = (typeof NEEDINGS)[number]

/**
 * ⛔ **The FOURTH facet: work this session left running outside the turn** (250, from 248's registry).
 *
 * ## Why a facet, and not a sixth DOING
 *
 * ⚠️ **"Idle AND something is running" is genuinely two facts**, and the three existing vocabularies
 * are each single-valued. A `doing: 'background'` would have to be chosen INSTEAD of `replying`,
 * `tool` or `idle` — so a model streaming its answer while a detached command ran could say only one
 * of the two true things. It would also need an avatar (`DOINGS` is the illustration set), and
 * promoting an idle session to a busy DOING is exactly the 042/089/099 bug `sessionDoing`'s own
 * precedence exists to prevent.
 *
 * ⛔ **And not a BEING.** `BEINGS` are the PROVIDER's liveness plus the two states we state ourselves;
 * they draw the underline, one value at a time. `background` there would shadow `live`/`silent` and
 * re-hue a line that means something else.
 *
 * Background work is not a `needing`: it asks nothing from the person and must not spend the attention channel. {@link workflowRunFacets} follows the same distinction.
 *
 * ## What it draws: a WORD, and nothing new
 *
 * ⚑ **No new avatar, no new badge, no fourth corner.** `081` collision A already spends the two
 * right-hand corners (NEEDING top, condition bottom), and inventing a mark would be a design
 * decision this dispatch has no design behind. The fact is ALREADY drawn — `248`'s registry sits
 * above the composer with the description, the kind and the stop button. What was missing is that
 * the WORDS disagreed with it. So this changes {@link standingOf} and nothing else, which is `219`'s
 * rule (*do not invent a second mechanism*) and `099`'s (one derivation, two projections).
 *
 * ⚠️ **The plate keeps the idle face, and that is the honest reading rather than an oversight.** The
 * avatar answers *what is the AGENT doing*, and the agent is not doing anything — a process it
 * detached is. `042`'s ruling stands: *"idle means we are no longer driving a turn."* What was never
 * true is that the one-word surfaces could stop there.
 */
/**
 * ⚑ **One rail row's plate and word** — what the rail draws for a conversation, and so what every
 * other surface drawing that conversation draws (`TheCast.railSays`; UI-001, UI-004). ⚑ Here, beside
 * the plate's own type, so a fold in `lib/` can take it without reaching into a composable.
 */
export interface RailSays {
  readonly detail?: string
  readonly facets: AgentFacets
  readonly word: string
  /**
   * ⚑ **W4.162 · the model and effort its row names** — the host's list's own (`model`,
   * `reasoningEffort`, or what the provider reported), for the agent panel's sub-agent cards.
   * Absent where the row names none.
   */
  readonly model?: string
  readonly effort?: string
}

export interface AgentFacets {
  doing?: Doing
  being?: Being
  needing?: Needing
  /**
   * Work this session started that is STILL RUNNING outside the turn — `248`'s level set, non-empty.
   *
   * ⚠️ Named for `DetachedWork` / `stopDetachedWork` / `BackgroundTasks.detachedAs`, which is what
   * this app already calls the fact. `running` was the first name and it was rejected: a prop called
   * `running` on an agent plate reads as *the agent is running*, which is the opposite of the state
   * it exists to describe.
   */
  detached?: boolean
  /**
   * 🔴 **The FIFTH facet: work this session has promised to do LATER** (258, from `253`'s level).
   *
   * Read scheduled state separately from {@link detached}. The background registry cannot identify a waiting cron when no process is currently running.
   *
   * A schedule is independent of avatar activity and provider liveness. It asks nothing from the person, so it also cannot use the needing badge. Keep it as a separate facet, allowing a model reply and waiting schedule to coexist.
   *
   * ⚑ **The bar's own condition** (`scheduleHeld`), whether or not the conversation's process runs.
   * ⚠️ Read off this window's fold, which lists what the provider last stated — so a view drawn from
   * its ledger wears the host's word instead, which knows whether a start will bring those jobs
   * back (D-029).
   */
  scheduled?: boolean
  /**
   * 🔴 **The SIXTH facet: the one wait this CONVERSATION is in** (636, from `621` §5.1 ·
   * `HO-095` §5.1 · `HO-096` §4) — the host's verdicts on who owes it the next move
   * ({@link ConversationWaiting.needsYou}, `.waitingOnTheAnswerOf`, `.waitingOnTheWorkOf`: D-017 ·
   * R19, D-036), read off `whatEachConversationIsWaitingOn` through `theWaitAsTheHostOwesIt` and
   * narrowed by {@link theWaitIn}.
   *
   * ## Represent a conversation's wait independently of its local activity
   *
   * > 🔴 ***He watched `Idle` on BroBot's header while Ada was actively working for him.***
   *
   * ⚠️ **Every fact needed to say otherwise was already folded** — `621` measured `aWorker` true
   * for that conversation the whole time — ⛔ **and there was no FACET to put it on.** The five
   * above are all read off `control`, which is this window's own fold of its own ledger; a child's
   * `work_replied` is written into the CHILD's ledger, so `RuntimeScreen`'s own note applies: *"no
   * window can derive this from its own stream."*
   *
   * ## ⚠️ Why a facet and not a sixth DOING, a BEING or a NEEDING — 250's three arguments, checked
   *
   * ⛔ **Not a DOING.** The vocabularies are single-valued, and a conversation replying while work
   * it gave out is still open would have to say one of two true things. ⚑ It would also need an
   * avatar, and the plate's honest face here is `idle`: the AGENT is doing nothing — another one
   * is.
   *
   * ⛔ **Not a BEING.** `BEINGS` are the PROVIDER's liveness plus the two states we state
   * ourselves, one at a time; this would shadow `live`/`silent` and re-hue a line about something
   * else.
   *
   * 🔴 **And not a NEEDING for two of its three values, which is the whole of `621` §5.2.**
   * {@link NEEDINGS} is *what the agent needs FROM YOU*. ⛔ `waiting-on-a-worker` **asks nobody for
   * anything** — `tasks.ts`' own docblock: *"It is the one wait with no addressee … the work is
   * simply out"* — and `waiting-on-an-answer` asks the AGENT that gave this conversation its work.
   * ⚠️ Mapping either onto a `Needing` would raise the `waiting` standing, put an amber *needs you*
   * mark on a conversation nobody is waiting on, and inflate `SideRail`'s `needingCount`, whose
   * title is *"N waiting on you"* — `HO-092` §3's shape exactly: **a count he cannot clear.**
   *
   * ⚑ **The third value IS a `Needing`-shaped fact and is treated as one** — see
   * {@link waitSummonsAPerson}, which is where that single-member split is argued and pinned.
   *
   * ## ⛔ Absent means *nothing was read*, never *nothing is outstanding*
   *
   * ⚠️ **Three absences reach this slot as one `undefined`, deliberately and only here** — see
   * {@link WaitReading}, which keeps them apart one call earlier. ⛔ An absent facet ADDS nothing:
   * the word a person then reads is the one the five facets above were already producing, and no
   * claim about work is made out of a read that did not happen.
   *
   * ⛔ **D-016 · commit 6 · a {@link ConversationWait}**: *waiting on you*, the wait a piece a
   * person gave reads, is said on the piece only (plan ruling 9) and never reaches this slot.
   */
  waiting?: ConversationWait
  /**
   * 🔴 **The SEVENTH facet: where the work this conversation HOLDS stands** (D-006 · F018) —
   * {@link ConversationWaiting.work}, read off the same reading as {@link waiting} through
   * `theWorkIn`.
   *
   * Turn status reports whether the agent runs, not whether delegated work is answered or stalled. Read the work facet only on an idle plate through {@link standingOf}; a running turn is already driving its work.
   *
   * ⛔ **Absent adds nothing**, on {@link waiting}'s rule: never *answered*, never *stalled*.
   */
  work?: HeldWork
  /**
   * 🔴 **F036 · the EIGHTH facet: who waits on an answer from THIS conversation** — its turn ended
   * with a question still open that another conversation put to it, as its parent or by name. The
   * askers, named as the host names them (`the owner of W1.2 · …`), oldest first; never empty.
   *
   * ⚑ **The host's word, carried on the state it pushes** (`runtime:states`): the window holds no
   * other conversation's ledger, so it reads this off the one state the host says of the
   * conversation (`whoItOwesIn`). ⛔ Absent adds nothing, {@link waiting}'s rule.
   */
  owes?: readonly [string, ...string[]]
}

/* ---------------------------------------------------------------------------
   Words — the accessible name, and the label a row carries beside the mark
   --------------------------------------------------------------------------- */

export const DOING_WORD: Record<Doing, string> = {
  idle: 'idle',
  working: 'working',
  thinking: 'thinking',
  tool: 'using a tool',
  compacting: 'compacting context',
  replying: 'replying',
  unknown: 'state unknown',
}

export const BEING_WORD: Record<Being, string> = {
  unstarted: 'not started',
  starting: 'starting',
  live: 'live',
  silent: 'silent',
  closing: 'closing',
  ended: 'ended',
  errored: 'errored',
}

/**
 * 🔴 **UI-008 · the one state's word for a person's answer or approval waiting** (F051) —
 * `agentStateWords`' *needs you*, the word the tools say, spelled once: the rail row, the word
 * under the plate, the pill, the shelf's attention row and the accessible name all take it here.
 * ⛔ It said *waiting*, *Waiting on you* and *idle* on three surfaces for one state.
 */
export const NEEDS_YOU = agentStateWords({ is: 'needs-you' })

/**
 * ⚑ **UI-008 · the two needings that make the state *needs you* say its word** — a permission and
 * a question ({@link summonsAttention}). ⛔ **`plan` keeps its own phrase**: a go-ahead blocks
 * nothing and is never the *needs you* state ({@link standingOf}), so it may not wear that word.
 */
export const NEEDING_WORD: Record<Needing, string> = {
  permission: `${NEEDS_YOU} (permission)`,
  question: `${NEEDS_YOU} (question)`,
  plan: 'waiting on you (plan approval)',
}

/**
 * 🔴 **The PLURAL NOUN a surface names a NEEDING by, when it is counting them** (577).
 *
 * ⛔ **Not {@link NEEDING_WORD}, and the difference is grammatical rather than editorial.** That
 * map writes an accessible name for ONE open card (*"needs you (permission)"*); this one writes
 * the noun a sentence about a POPULATION needs — *"No permissions or questions are on a card here"*
 * (⚑ **re-worded at `602`**; it read *"have been raised here"* until `589` measured
 * that a question `ask_question` raised IS raised here and draws no card). ⚠️ A surface that reached
 * for `NEEDING_WORD` to build that sentence would put *needs you* into a heading, which is
 * the collision `250` refused in `session-panel.ts`'s own docblock and `STANDING_LABEL.waiting`
 * already owns.
 *
 * ⛑ **Exhaustive over {@link NEEDINGS} for that vocabulary's own stated reason** — *"the … `Record`s
 * below are what make a member with nothing to draw a compile error rather than a blank badge"*.
 * ⚠️ **That sentence counts THREE and there are four of them now**; `577` added this one and left
 * the count out of the quotation rather than restating a number in prose that nothing checks
 * (`a-number-can-survive-the-death-of-its-derivation`). ⚑ `plan` has a noun even though
 * {@link summonsAttention} refuses it today: the
 * entry is what a heading would say if that predicate ever widened, and it is the negative control
 * `the-heading-and-what-it-counts.test.ts` sweeps against.
 */
export const NEEDING_NOUN: Record<Needing, string> = {
  permission: 'permissions',
  question: 'questions',
  plan: 'go-aheads',
}

/**
 * 🔴 **Which NEEDINGS may summon attention — the closed set, in ONE place** (446).
 *
 * ⛔ **`plan` is the exclusion.** A permission freezes the composer and a question holds the turn.
 * ⚑ A go-ahead is an offer the conversation carries on without, so it is a NEEDING and is
 * deliberately not attention: a surface that treated it as one would put an amber
 * row on a conversation nobody is waiting on.
 *
 * ⚠️ **A predicate rather than a list, and it is exported because it had FOUR copies.** `standingOf`
 * held one, `SessionShelf.vue`'s attention row held another, and each of the two behavioural
 * oracles holds its own — so a member added to {@link NEEDINGS} was four edits, and `446` made all
 * four. ⛔ The two oracles keep theirs on purpose (a test that asked this function would measure
 * nothing); the two PRODUCT copies are now one.
 */
export function summonsAttention(needing: Needing | undefined): boolean {
  return needing === 'permission' || needing === 'question'
}

/**
 * Which badge a conversation wears, from what is actually open in it.
 *
 * Permission outranks question outranks plan: a permission freezes the composer (063), a question
 * holds the turn, and a plan go-ahead blocks nothing at all — it is standing and can be pressed
 * whenever. One slot, most-blocking first.
 *
 * ⛔ **This is the function the rail and the pane BOTH call, on the same numbers** — `099`'s whole
 * repair, and the reason `recordFacets`' comment says *"the rail and the pane cannot answer
 * differently"*.
 */
export function needingFor(input: {
  permissions: number
  questions: number
  planNeedsGoAhead: boolean
}): Needing | undefined {
  if (input.permissions > 0) return 'permission'
  if (input.questions > 0) return 'question'
  if (input.planNeedsGoAhead) return 'plan'
  return undefined
}
