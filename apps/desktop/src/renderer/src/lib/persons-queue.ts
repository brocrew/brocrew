import type { PersonsQuestionsRead } from '../../../shared/persons-questions-read'
import type {
  LedgerWalk,
  PersonsDecision,
  PersonsQuestion,
} from '../../../shared/question-contracts'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import { computed, reactive, ref, type Ref } from 'vue'
import type { StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
// ⚑ **F097 · the work whose agent answered a person, carried beside the rows and counted with them**
// — see {@link WaitingOnWhoWroteView} for why it is beside them and not one of them.
import type { WaitingOnWhoWrote } from '../../../shared/waiting-on-who-wrote'
// ⚑ **D-017 · R19 · the asks against an identity's rules, carried beside the rows** — see
// {@link InstructionAsksView} for why they are beside them and not one of them.
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { ProviderLimitSeen } from '../../../shared/provider-limit'
import type { LimitsDisplayState } from './limits-display'
import type { AttentionRequest } from './attention'
import {
  questionsOnly,
  todoAnsweredSays,
  todosOf,
  workWaitsView,
  type IncidentsRead,
  type TodoRow,
  type WorkEntry,
} from './work-waits'
// ⚑ **UI-009 · a question this app asked is drawn and answered as `QuestionCard`** — see
// {@link PersonsQueueRow.question}.
import type { QueuePress } from './question-card'
import { createCardDrafts } from './card-drafts'
import { agoWords } from './clock'
import { namesakesIn, type PersonsQueueRow, type PersonsQueueWorld } from './persons-queue-rows'
import { personsQueueView } from './persons-queue-view'
import {
  type StoppedWorkRow,
  eachStopOnce,
  instructionAsksView,
  mcpServerRequestsView,
  providerLimitsView,
  stalledWorkView,
  stopKey,
  stoppedWorkView,
  waitingOnWhoWroteView,
} from './persons-queue-beside'
import { cornerHead } from './persons-queue-corner'
import type {
  McpServerRequestSettledHere,
  PersonsQueue,
  PersonsQueueDoors,
  StoppedWorkCard,
  TodoCard,
  WorkCard,
  WorkPart,
} from './persons-queue-contract'

export {
  byBlockedSince,
  KIND_WORDS,
  DID_WORDS,
  isAnApproval,
  namesakesIn,
  namesakeSays,
} from './persons-queue-rows'
export type {
  PersonsQueueDid,
  PersonsQueueHop,
  PersonsQueueKind,
  PersonsQueueRow,
  NoAnswerHere,
  PersonsQueueWorld,
} from './persons-queue-rows'
export { personsQueueView } from './persons-queue-view'
export type { PersonsQueueView } from './persons-queue-view'
export {
  providerLimitsView,
  stalledWorkLead,
  stalledWorkView,
  instructionAsksView,
  waitingOnWhoWroteView,
} from './persons-queue-beside'
export type {
  ProviderLimitsView,
  StalledWorkRow,
  InstructionAskRow,
  InstructionAsksView,
  WaitingOnWhoWroteRow,
  WaitingOnWhoWroteView,
} from './persons-queue-beside'
export { LOOK, stopKey } from './persons-queue-beside'
export { cornerHead } from './persons-queue-corner'
export type { PersonsQueue, PersonsQueueDoors, TodoCard } from './persons-queue-contract'

/**
 * 🔴 **The queue that ends at a person — what has been escalated to YOU, and the chain that says
 * why** (401, HO-007 criterion 11, HO-018 §5 item 3).
 *
 * ⚑ The PO's words for why this exists at all:
 *
 * > ⛔ **"A chain that stops before the person is not a chain — it is the feature not existing,
 * > disclosed as a backend."**
 *
 * ## ⛔ Why it is a module and not a component, and why there are two surfaces
 *
 * ⚠️ **`spawn-safety.ts`'s shape, one subject over, and for the same measured reason.** `390`
 * proved that a control which only exists when nothing else is open is not available at the moment
 * a person reaches for it: every `OverlayHost` is a fixed `inset: 0` `aria-modal` layer with a
 * focus trap and it deliberately covers the rail. ⛔ **A question is exactly what a person opens a
 * sheet to answer**, so a queue reachable only with everything closed is `390` again with the
 * subject changed. So the same rows are drawn twice — on *Waiting on you*, and in the overlay layer —
 * and this file is what makes "twice" safe: **one state, and one derivation of every word that
 * MOVES**, and the fixed copy said once (see {@link KIND_WORDS} and {@link sinceWords}).
 *
 * ## 🔴 It is a POLL, and that is a measurement rather than a preference
 *
 * ⛔ **Nothing pushes a question at this window, and three independent facts each make that
 * true.** (1) `RequestRoutedEvent` is written into the ledger of the CHILD that asked, and a
 * spawned child is reserved under no owner — its sink is `NO_SURFACE`, whose `alive` is `false`, so
 * `RuntimeHost.emitOurs` returns before it sends. (2) A row for a conversation this host is not
 * running is written straight to the database by `SessionStore` with no wire message at all.
 * (3) Even in the window that DOES own the child, `transcript.ts` draws nothing for that row at
 * all — the words are already on the page.
 *
 * ⚑ **612 · the three facts named `RequestEscalatedEvent` until `HO-088` §3.1 removed the only
 * thing that wrote one.** ⛔ **Every one of them is unchanged and the SUBJECT moved** — which is
 * the strongest form this argument has ever had, because the row that makes a question a person's
 * is now the ROUTING itself, written by `ask_question` or `pass_question_up`.
 *
 * ⚠️ **So the only honest cadence is asking.** {@link LOOK_EVERY_MS} says how often and why.
 *
 * ## ⚠️ What this surface may NOT do, all four, from the brief
 *
 *  - ⛔ **It never answers.** Knowledge escalates; authority does not. A person answers a question
 *    on the card, in the conversation it was raised in, through `respondUserInput` — the door that
 *    has always been there. This takes them to it and does nothing else.
 *  - ⛔ **It never invents an actor.** `PersonsQuestion` carries no decider and this adds none.
 *  - ⛔ **It never implies a question is answerable when it is not.** See {@link PersonsQueueRow}
 *    on `held`, and {@link personsQueueView} on why a CLOSED question can never appear here.
 *  - ⛔ **It never rounds the count.** {@link PersonsQueueView.count} is `rows.length`.
 *
 * ## 🔴 TWO populations, from two readers, and they are not the same kind of thing
 *
 * ⛔ **`401` drew the queue and could not see the population a spawned child actually lands in.**
 * `402` performed the loop live and measured it: every spawned child is `ask` BY RAIL, so its first
 * consequential tool call parks on a permission card — and `questionsForAPerson` is structurally
 * unable to list one, because a permission never travelled and so was never escalated. **Three
 * permissions needed a person on one worker and that queue listed none of them.**
 *
 * ⚑ **So there are two readers, and the difference is the reason there are two rather than one
 * widened one:**
 *
 * | {@link PersonsQueueRow.kind} | reader | what it promises |
 * |---|---|---|
 * | `a-question` | `questionsForAPerson` | an agent asked something a PERSON has to answer. A parent may still answer it (`HO-088` §2.3); the chain is the walk; the age is {@link aPersonsSince} |
 * | `a-decision` | `decisionsForAPerson` | a request never travelled at all. **No parent may ever answer it**; the chain is one hop; the age is the routing's own `at` |
 *
 * ⛔ **Knowledge escalates; authority does not**, and criterion 10's negative rides on the first
 * reader being unable to return the second's rows. ⚠️ **They are merged HERE and nowhere earlier**
 * — one list, one count, one summons — because a person does not have two inboxes; what stops the
 * merge being a blend is that every row says which it is, in its own chain and in its own words.
 *
 * ## 🔴 One ORDER over both, and it is criterion 17's whole first clause (434)
 *
 * ⛔ **`403` concatenated them — every escalated row, then every decision — and each reader sorted
 * its own population.** So the list was ordered twice and globally not at all: a permission a child
 * parked on nine minutes ago sat below a question that became a person's four seconds ago, because
 * of which READER found it. ⚠️ HO-024 criterion 17 says *"ordered, with the oldest-blocked first"*,
 * and an order that is a function of the reader is not that.
 *
 * ⚑ **So the merge sorts, on {@link PersonsQueueRow.blockedSince}** — see
 * {@link byBlockedSince} for the comparator and {@link PersonsQueueRow.blockedSinceIs} for the
 * thing that makes one number out of several clocks honest: each row says WHICH instant its own
 * number is, so *oldest-blocked-first* is one ordering over several facts rather than one fact
 * invented over several populations.
 */

/**
 * ⛔ **How often this window asks whether anything has become a person's** (401).
 *
 * ## ⛔ 612 · its derivation is GONE and its JOB grew (HO-088 §3.1)
 *
 * ⚠️ **It said: *"derived from the deadline it is watching, not chosen. `ESCALATION_WINDOW_MS` is
 * 30 s (398, measured by 353), so a question becomes a person's at most one window after it is
 * asked and then waits on a human — this is a sixth of that."*** ⛔ **There is no deadline.** A
 * question is a person's the INSTANT its routing row is written: `611`'s `ask_question` addresses
 * one there in one call, and `pass_question_up` carries one there in one act.
 *
 * 🔴 **So the number did not move and everything it was FOR did** —
 * `a-number-can-survive-the-death-of-its-derivation`, caught by the dispatch that killed the
 * derivation rather than by the one that trips over it later.
 *
 * ## ⚑ What it is for NOW, and it is a stronger claim than the one it replaces
 *
 * ⛔ **This poll is the WHOLE latency between an agent asking and a person knowing.** Every
 * population it feeds — a question, a decision, stalled work — is a person's
 * from the instant its row is written, and nothing pushes (see `RuntimeScreen.lookForWhatIsYours`
 * for the three facts). ⚠️ **It used to bound staleness against a clock that moved in thirties; it
 * now bounds it against zero.**
 *
 * ⚑ **Five seconds is held by the COST argument, which is the half that survived intact** — and it
 * is why the number is not shorter rather than why it is this one. ⛔ **Not two seconds, which is
 * what `ChildWorkViewer` polls at.** That read *"costs a buffer read and nothing else"*; this one
 * is a fold of every ledger that has ever routed a request. ⚠️ **And nothing makes it longer**: a
 * summary may be thirty seconds stale (`DISTIL_EVERY_MS`), a list of a person's own obligations
 * may not.
 *
 * 🔴 **What would settle it is a MEASUREMENT nobody has taken** — the wall-clock cost of one look
 * against a workspace of N routing ledgers. ⛔ `612` did not take it and does not pretend the
 * number is derived; what it has is a reason to keep it and a named reason it is not two.
 */
// Questions, approvals and other actionable queue readings refresh every five seconds.
export const LOOK_EVERY_MS = 5_000
// Provider-limit warnings refresh less often; explicit refreshes still read them immediately.
export const LIMITS_LOOK_EVERY_MS = 30_000

/** A skipped scheduled limit read leaves the caller's last answer and read status untouched. */
export function limitsReadCadence(now: () => number = () => Date.now()) {
  let lastScheduledAt: number | null = null
  return async <Answer>(
    read: () => Promise<Answer>,
    scheduled = false,
  ): Promise<Answer | undefined> => {
    const at = now()
    if (
      scheduled &&
      lastScheduledAt !== null &&
      at >= lastScheduledAt &&
      at - lastScheduledAt < LIMITS_LOOK_EVERY_MS
    ) {
      return undefined
    }
    // The first look anchors the schedule; explicit refreshes do not postpone it.
    if (scheduled || lastScheduledAt === null) lastScheduledAt = at
    return read()
  }
}

/** How many settled cards a window keeps, newest first. */
const SETTLED_CARDS_KEPT = 10

/**
 * ⛔ **The world before any look has landed** — and `lastLookAnswered` is TRUE in it, which is the
 * one value that reads backwards and is right.
 *
 * ⚠️ **`stale` is *a read that used to answer has stopped*, so before the first look there is
 * nothing to have stopped.** ⛔ Seeding it false would draw *"one list has stopped answering"* on
 * a window that has been open for four milliseconds, which is `086` with the sign flipped: a
 * disclosure nobody can act on, every launch, until it is ignored.
 */
/**
 * ⛔ **Before any look for a wall** (533) — and `lastLookAnswered` is TRUE in it, which is
 * {@link NOTHING_LOOKED_AT_YET}'s own reason: *stale* is a read that used to answer and has
 * stopped, and before the first look nothing has stopped.
 */
const NOBODY_HAS_LOOKED_FOR_A_WALL = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<ProviderLimitSeen> | null; lastLookAnswered: boolean }

/**
 * ⛔ **Before any look for stalled work** (557) — {@link NOBODY_HAS_LOOKED_FOR_A_WALL}'s reason
 * exactly: *stale* is a read that used to answer and has stopped, and before the first look nothing
 * has stopped.
 */
const NOBODY_HAS_LOOKED_FOR_A_STALL = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<StalledWork> | null; lastLookAnswered: boolean }

/**
 * ⛔ **Before any look for an ask** (D-017 · R19) — {@link NOBODY_HAS_LOOKED_FOR_A_STALL}'s reason
 * exactly: *stale* is a read that used to answer and has stopped, and before the first look nothing
 * has stopped.
 */
const NOBODY_HAS_LOOKED_FOR_AN_ASK = {
  walked: null,
  lastLookAnswered: true,
  nameOf: (slug: string) => slug,
} as const satisfies {
  walked: readonly InstructionAskWaiting[] | null
  lastLookAnswered: boolean
  nameOf: (slug: string) => string
}

/**
 * ⛔ **Before any look for the work waiting on a person's reply** (F097) —
 * {@link NOBODY_HAS_LOOKED_FOR_A_STALL}'s reason exactly.
 */
const NOBODY_HAS_LOOKED_FOR_A_REPLY = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<WaitingOnWhoWrote> | null; lastLookAnswered: boolean }

/** Before any look for open work no other list shows, for the stalls' reason. */
const NOBODY_HAS_LOOKED_FOR_AN_INCIDENT: IncidentsRead = { incidents: null, lastLookAnswered: true }

/** Before any look for stopped work, for the stalls' reason. */
const NOBODY_HAS_LOOKED_FOR_A_STOP = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<StoppedWorkForAPerson> | null; lastLookAnswered: boolean }

/** Before any look for a request to register an MCP server, for the asks' reason. */
const NOBODY_HAS_LOOKED_FOR_A_SERVER_REQUEST = {
  walked: null,
  lastLookAnswered: true,
  nameOf: (slug: string) => slug,
} as const satisfies {
  walked: readonly McpServerRequestForAPerson[] | null
  lastLookAnswered: boolean
  nameOf: (slug: string) => string
}

const NOTHING_LOOKED_AT_YET: PersonsQueueWorld = {
  held: new Set<string>(),
  answerable: new Map<string, AttentionRequest>(),
  // ⚑ **468 · empty, and unlike `lastLookAnswered` there is nothing backwards about it**: this
  // window has answered nothing before it has drawn anything.
  answeredFromHere: new Set<string>(),
  now: 0,
  lastLookAnswered: { questions: true, decisions: true },
}

export function createPersonsQueue(): PersonsQueue {
  const answered: Ref<PersonsQuestionsRead<PersonsQuestion> | null> = ref(null)
  const decided: Ref<LedgerWalk<PersonsDecision> | null> = ref(null)
  // ⚑ **533 · the walls, and whether the last look for them answered.** ⛔ Held as ONE ref rather
  // than two, because {@link providerLimitsView} reads them together and a band that had the walls
  // of one look beside the answered-ness of another would disclose the wrong hole.
  const walls = ref<{
    walked: LedgerWalk<ProviderLimitSeen> | null
    lastLookAnswered: boolean
    display?: LimitsDisplayState
  }>(NOBODY_HAS_LOOKED_FOR_A_WALL)
  // ⚑ **557 · held as ONE ref for the walls' reason**, so a band drawn from one look's rows and
  // another look's answered-ness cannot disclose the wrong hole.
  const stalledWork = ref<{
    walked: LedgerWalk<StalledWork> | null
    lastLookAnswered: boolean
  }>(NOBODY_HAS_LOOKED_FOR_A_STALL)
  // ⚑ **D-017 · R19 · held as ONE ref for the walls' reason**, so a list drawn from one look's rows
  // and another look's answered-ness cannot disclose the wrong hole.
  const asked = ref<{
    walked: readonly InstructionAskWaiting[] | null
    lastLookAnswered: boolean
    nameOf: (slug: string) => string
  }>(NOBODY_HAS_LOOKED_FOR_AN_ASK)
  // ⚑ **F097 · held as ONE ref for the walls' reason**, so a list drawn from one look's rows and
  // another look's answered-ness cannot disclose the wrong hole.
  const replyOwed = ref<{
    walked: LedgerWalk<WaitingOnWhoWrote> | null
    lastLookAnswered: boolean
  }>(NOBODY_HAS_LOOKED_FOR_A_REPLY)
  // Held as one ref for the walls' reason.
  const serverAsked = ref<{
    walked: readonly McpServerRequestForAPerson[] | null
    lastLookAnswered: boolean
    nameOf: (slug: string) => string
  }>(NOBODY_HAS_LOOKED_FOR_A_SERVER_REQUEST)
  const stoppedWork = ref<{
    walked: LedgerWalk<StoppedWorkForAPerson> | null
    lastLookAnswered: boolean
  }>(NOBODY_HAS_LOOKED_FOR_A_STOP)
  const world = ref<PersonsQueueWorld>(NOTHING_LOOKED_AT_YET)
  const looked = ref(false)
  let doors: PersonsQueueDoors | null = null
  // ⚑ **UI-009 · what each question card's last press came to** — see {@link PersonsQueue.presses}.
  const presses = reactive(new Map<string, QueuePress>())
  const cards = createCardDrafts()
  // The last row each question the person is answering was drawn from, by request: a short read can
  // leave it out before a later one says it was withdrawn.
  const lastAnswering = new Map<string, PersonsQueueRow>()
  // The rows of questions withdrawn while the person was answering them, by request.
  const withdrawnFrom = reactive(new Map<string, PersonsQueueRow>())
  // The requests to register an MCP server whose press has not been answered yet, the words for a
  // press that left one waiting, and the ones decided here.
  const deciding = reactive(new Set<string>())
  const pressed = reactive(new Map<string, string>())
  const settledHere = reactive(new Map<string, McpServerRequestSettledHere>())
  // The same requests, kept until a look no longer lists them: Dismiss takes the card away, and a
  // refused look keeps the last list, which still names a request already decided.
  const decidedHere = reactive(new Set<string>())
  // Hand-backs from this window, by stop (`stopKey`), kept apart from what the looks list. Each
  // press has its own number, so an answer only lands while its own press is the one on its way.
  const handingBack = reactive(new Map<string, { row: StoppedWorkRow; press: number }>())
  const incidentsRead = ref<IncidentsRead>(NOBODY_HAS_LOOKED_FOR_AN_INCIDENT)
  // To-do answers from this window, by request id, fenced per press like a hand-back.
  const answeringTodo = reactive(new Map<string, { row: TodoRow; press: number }>())
  const todoSaid = reactive(
    new Map<string, { row: TodoRow; said: string; taken: boolean; held?: true }>(),
  )
  let todoPresses = 0
  /** The to-dos the last answered read listed; `null` before any read answered. */
  let listedTodos: ReadonlySet<string> | null = null
  const closingWork = reactive(new Set<string>())
  const closedWork = reactive(new Map<string, { ok: boolean; said: string }>())
  let closeGeneration = 0
  // Take-backs pressed on a work entry, by list and piece, fenced per press.
  const takingEntry = reactive(new Map<string, { entry: WorkEntry; press: number }>())
  const entrySaid = reactive(new Map<string, { entry: WorkEntry; said: string }>())
  let entryPresses = 0
  const entryKey = (part: WorkPart, entry: WorkEntry): string => `${part}:${entry.key}`
  let handBackPresses = 0
  const handedBack = reactive(new Map<string, { row: StoppedWorkRow; said: string }>())

  const beginPress = <Pending extends { press: number }, Result>(
    pending: Map<string, Pending>,
    results: Map<string, Result>,
    key: string,
    value: Pending,
  ) => {
    pending.set(key, value)
    results.delete(key)
    const stillMine = (): boolean => pending.get(key)?.press === value.press
    const finish = (): void => {
      if (stillMine()) pending.delete(key)
    }
    return { stillMine, finish }
  }

  // A question the host marked as an action is a to-do, drawn on its own card and not as a question.
  const view = computed(() =>
    personsQueueView(questionsOnly(answered.value), decided.value, world.value),
  )
  // One list for every card to draw from; the view's own while nothing withdrawn is kept.
  const cardRows = computed((): readonly PersonsQueueRow[] => {
    const rows = view.value?.rows ?? []
    if (withdrawnFrom.size === 0) return rows
    const merged = [...rows]
    for (const kept of withdrawnFrom.values()) {
      const since = kept.blockedSince
      const later = merged.findIndex((row) => (row.blockedSince ?? Infinity) > (since ?? Infinity))
      merged.splice(later < 0 ? merged.length : later, 0, {
        ...kept,
        since: since === null ? null : agoWords(since, world.value.now),
      })
    }
    return merged
  })
  // ⛔ **The SAME `now` the rows' ages are drawn against** — see {@link ProviderCondition.says}.
  const limits = computed(() =>
    providerLimitsView(
      walls.value.walked,
      walls.value.lastLookAnswered,
      world.value.now,
      walls.value.display,
    ),
  )
  // ⛔ **The SAME `now` and the SAME `held` set the rows above are drawn against** — two lines on
  // one card may not measure from two instants, and a button may not say *Open* on one row and
  // *Take it over* on another for the same conversation.
  // One stop drawn once across the untold and told reads.
  const attentionReady = computed(() => ({
    todos: answered.value !== null,
    incidents: incidentsRead.value.incidents !== null,
  }))
  const workWaits = computed(() =>
    workWaitsView(
      {
        todos: answered.value === null ? null : todosOf(answered.value),
        incidents: incidentsRead.value.incidents,
        lastLookAnswered: {
          todos: world.value.lastLookAnswered.questions,
          incidents: incidentsRead.value.lastLookAnswered,
        },
        incidentsShort: {
          rowsUnread: incidentsRead.value.rowsUnread ?? 0,
          ...(incidentsRead.value.ledgersSkipped === undefined
            ? {}
            : { ledgersSkipped: incidentsRead.value.ledgersSkipped }),
        },
      },
      world.value.now,
    ),
  )
  // A piece drawn as needing a look or being picked back up is not drawn again as stalled or stopped.
  const outsideWorkWaits = <Row extends { readonly piece: string }>(
    walk: LedgerWalk<Row> | null,
  ): LedgerWalk<Row> | null =>
    walk === null
      ? null
      : { ...walk, rows: walk.rows.filter((one) => !workWaits.value.shown.has(one.piece)) }
  const eachOnce = computed(() =>
    eachStopOnce(
      outsideWorkWaits(stalledWork.value.walked),
      outsideWorkWaits(stoppedWork.value.walked),
    ),
  )
  const workCards = computed(() => {
    const cardsOf = (part: WorkPart): WorkCard[] => {
      const listed = workWaits.value[part].rows.map((entry) => ({
        entry,
        listed: true,
        pending: takingEntry.has(entryKey(part, entry)),
        said: entrySaid.get(entryKey(part, entry))?.said ?? null,
      }))
      const shown = new Set(listed.map((card) => entryKey(part, card.entry)))
      const kept: WorkCard[] = []
      for (const [key, { entry, said }] of entrySaid) {
        if (key.startsWith(`${part}:`) && !shown.has(key))
          kept.push({ entry, listed: false, pending: takingEntry.has(key), said })
      }
      for (const [key, { entry }] of takingEntry) {
        if (key.startsWith(`${part}:`) && !shown.has(key) && !entrySaid.has(key))
          kept.push({ entry, listed: false, pending: true, said: null })
      }
      return [...listed, ...kept]
    }
    return { incidents: cardsOf('incidents'), recoveries: cardsOf('recoveries') }
  })
  const todoCards = computed((): readonly TodoCard[] => {
    const listed = workWaits.value.todos.rows.map((row) => {
      const said = todoSaid.get(row.key)
      return {
        row,
        listed: true,
        pending: answeringTodo.has(row.key),
        said: said?.said ?? null,
        taken: said?.taken === true,
        ...(said?.held === true ? { held: true as const } : {}),
      }
    })
    const shown = new Set(listed.map((card) => card.row.key))
    const kept: TodoCard[] = []
    for (const [key, { row, said, taken, held }] of todoSaid) {
      if (!shown.has(key))
        kept.push({ row, listed: false, pending: false, said, taken, ...(held ? { held } : {}) })
    }
    for (const [key, { row }] of answeringTodo) {
      if (!shown.has(key) && !todoSaid.has(key))
        kept.push({ row, listed: false, pending: true, said: null, taken: false })
    }
    return [...listed, ...kept]
  })
  const stalled = computed(() =>
    stalledWorkView(
      eachOnce.value.stalls,
      stalledWork.value.lastLookAnswered,
      world.value.now,
      world.value.held,
    ),
  )

  const stopped = computed(() =>
    stoppedWorkView(eachOnce.value.stops, stoppedWork.value.lastLookAnswered),
  )
  const stoppedCards = computed((): readonly StoppedWorkCard[] => {
    const listed = (stopped.value?.rows ?? []).map((row) => ({
      row,
      listed: true,
      pending: handingBack.has(stopKey(row)),
      said: handedBack.get(stopKey(row))?.said ?? null,
    }))
    const shown = new Set(listed.map((card) => stopKey(card.row)))
    const kept = new Map<string, StoppedWorkCard>()
    for (const [key, { row, said }] of handedBack) {
      if (!shown.has(key)) kept.set(key, { row, listed: false, pending: false, said })
    }
    for (const [key, { row }] of handingBack) {
      if (!shown.has(key)) kept.set(key, { row, listed: false, pending: true, said: null })
    }
    return [...listed, ...kept.values()]
  })

  const asks = computed(() =>
    instructionAsksView(asked.value.walked, asked.value.lastLookAnswered, asked.value.nameOf),
  )
  // ⚑ **F097** — and the SAME `now` and `held` as the stalled band, for its reason one list over.
  const waitingOnWhoWrote = computed(() =>
    waitingOnWhoWroteView(
      replyOwed.value.walked,
      replyOwed.value.lastLookAnswered,
      world.value.now,
      world.value.held,
    ),
  )
  // A request decided here leaves the list at once, though the next look has not dropped it yet.
  const serverRequests = computed(() => {
    const read = mcpServerRequestsView(
      serverAsked.value.walked,
      serverAsked.value.lastLookAnswered,
      serverAsked.value.nameOf,
    )
    return read === null
      ? null
      : { ...read, rows: read.rows.filter((one) => !decidedHere.has(one.requestId)) }
  })
  const serverRequestsSettled = computed(() => [...settledHere.values()].reverse())
  const corner = computed(() =>
    cornerHead(
      view.value,
      asks.value,
      waitingOnWhoWrote.value,
      serverRequests.value,
      workWaits.value.todos,
    ),
  )

  const mayBeShort = computed(
    () =>
      (view.value?.mayBeShort ?? false) ||
      // ⚑ **D-017 · R19** — and a look for asks that has not answered: the asks are owed by a person.
      asks.value?.partial === true ||
      asks.value?.stale === true ||
      // …and a look for the agents' requests to register an MCP server that has not answered.
      serverRequests.value?.partial === true ||
      serverRequests.value?.stale === true ||
      // ⚑ **F097** — and the work waiting on a person's reply, owed by a person too: its two holes.
      waitingOnWhoWrote.value?.unread === true ||
      (waitingOnWhoWrote.value?.short ?? null) !== null ||
      stalled.value?.unread === true ||
      (stalled.value?.short ?? null) !== null ||
      stopped.value?.unread === true ||
      (stopped.value?.short ?? null) !== null ||
      workWaits.value.todos.unread ||
      workWaits.value.incidents.unread ||
      workWaits.value.incidents.short !== null,
  )

  return {
    view,
    looked: computed(() => looked.value),
    namesakes: computed(() => namesakesIn(view.value?.rows ?? [])),
    limits,
    stalled,
    stopped,
    mayBeShort,
    asks,
    waitingOnWhoWrote,
    serverRequests,
    corner,
    take(row) {
      doors?.travel(row)
    },
    settle(row, decision) {
      doors?.settle(row, decision)
    },
    async answer(row, response) {
      const door = doors?.answer
      if (door === undefined || presses.get(row.key)?.is === 'sending') return
      presses.set(row.key, { is: 'sending' })
      const said = await door(row, response)
      // ⚑ Taken: *answer sent* stands until the next look drops the row. Not taken: the host's
      // words, and the card is open again.
      if (said !== null) presses.set(row.key, { is: 'refused', said })
    },
    async move(row, decision) {
      const door = doors?.move
      if (door === undefined || presses.get(row.key)?.is === 'sending') return
      presses.set(row.key, { is: 'sending' })
      const said = await door(row, decision)
      // ⚑ Taken: *answer sent* stands until the next look drops the row. Not taken: the host's
      // words, and the card is open again.
      if (said !== null) presses.set(row.key, { is: 'refused', said })
    },
    presses,
    typedAnswers: cards.typedAnswers,
    cardRows,
    withdrawnKeys: computed(() => new Set([...withdrawnFrom.values()].map((row) => row.key))),
    closeWithdrawn(requestId) {
      withdrawnFrom.delete(requestId)
      lastAnswering.delete(requestId)
      cards.drop(requestId)
    },
    todoNotes: cards.todoNotes,
    unsentCards: cards.unsent,
    closedCardSlots: cards.closedSlots,
    restoreCard: cards.restore,
    takeOver(row) {
      doors?.takeOver(row)
    },
    openWork(row) {
      doors?.open(row.sessionId)
    },
    handBack(row) {
      const door = doors?.handBack
      const key = stopKey(row)
      if (door === undefined || handingBack.has(key)) return
      const press = ++handBackPresses
      const { stillMine, finish } = beginPress(handingBack, handedBack, key, { row, press })
      void door(row.label)
        .then((said) => {
          if (stillMine()) handedBack.set(key, { row, said })
        })
        .finally(finish)
    },
    stoppedCards,
    closingWork,
    closedWork,
    closeWork(piece) {
      const door = doors?.closeWork
      if (door === undefined || closingWork.has(piece) || closedWork.get(piece)?.ok) return
      const generation = closeGeneration
      closingWork.add(piece)
      closedWork.delete(piece)
      void door(piece)
        .then(
          (result) => {
            if (generation === closeGeneration) closedWork.set(piece, result)
          },
          () => {
            if (generation === closeGeneration)
              closedWork.set(piece, { ok: false, said: 'That piece did not close. Try again.' })
          },
        )
        .finally(() => {
          if (generation === closeGeneration) closingWork.delete(piece)
        })
    },
    workWaits,
    attentionReady,
    todoCards,
    answerTodo(row, done, note) {
      const door = doors?.answerTodo
      if (door === undefined || answeringTodo.has(row.key)) return
      const press = ++todoPresses
      const { stillMine, finish } = beginPress(answeringTodo, todoSaid, row.key, {
        row,
        press,
      })
      void door(row.sessionId, row.key, done, note.trim())
        .then((answer) => {
          if (!stillMine()) return
          const refused = typeof answer === 'string' ? answer : null
          // A refusal is about a request that is still asked: one a read has dropped meanwhile
          // is gone, and its card goes with it.
          if (refused !== null && listedTodos !== null && !listedTodos.has(row.key)) return
          todoSaid.set(row.key, {
            row,
            said:
              typeof answer === 'string'
                ? answer
                : answer === null
                  ? todoAnsweredSays(row.askedByName, done)
                  : answer.kept,
            taken: refused === null,
            ...(typeof answer === 'object' && answer !== null ? { held: true as const } : {}),
          })
        })
        .finally(finish)
    },
    dismissTodo(row) {
      todoSaid.delete(row.key)
    },
    workCards,
    takeBackEntry(part, entry) {
      const door = doors?.handBack
      const key = entryKey(part, entry)
      if (door === undefined || takingEntry.has(key)) return
      const press = ++entryPresses
      const { stillMine, finish } = beginPress(takingEntry, entrySaid, key, { entry, press })
      void door(entry.label)
        .then((said) => {
          if (stillMine()) entrySaid.set(key, { entry, said })
        })
        .finally(finish)
    },
    dismissEntry(part, entry) {
      entrySaid.delete(entryKey(part, entry))
    },
    openFile(resource) {
      doors?.openFile?.(resource)
    },
    dismissHandBack(row) {
      handedBack.delete(stopKey(row))
    },
    decideInstruction(askId, approve) {
      doors?.decideInstruction?.(askId, approve)
    },
    decideMcpServerRequest(requestId, approve) {
      const door = doors?.decideMcpServerRequest
      const row = serverRequests.value?.rows.find((one) => one.requestId === requestId)
      if (door === undefined || row === undefined || deciding.has(requestId)) return
      deciding.add(requestId)
      pressed.delete(requestId)
      void door(requestId, approve)
        .then((ack) => {
          // Still waiting: the words stay on its card. Over: the card stays, saying how it ended.
          if (ack.outcome === 'refused' && ack.stillOpen) {
            pressed.set(requestId, ack.reason)
            return
          }
          settledHere.set(requestId, { row, said: ack.reason ?? '' })
          decidedHere.add(requestId)
          for (const kept of [...settledHere.keys()].slice(0, -SETTLED_CARDS_KEPT)) {
            settledHere.delete(kept)
          }
        })
        .finally(() => deciding.delete(requestId))
    },
    deciding,
    serverRequestPressed: pressed,
    serverRequestsSettled,
    dismissServerRequest(requestId) {
      settledHere.delete(requestId)
    },
    supply(
      next,
      nextDecisions,
      nextWorld,
      nextDoors,
      nextLimits,
      nextStalled,
      nextAsks,
      nextOwed,
      nextServerRequests,
      nextStopped,
      nextIncidents,
    ) {
      // Read before this look replaces the rows: a withdrawn question the person was answering keeps
      // the row it was last drawn from.
      for (const row of view.value?.rows ?? [])
        if (row.question && cards.answering(row.requestId)) lastAnswering.set(row.requestId, row)
      for (const requestId of next?.withdrawn ?? []) {
        if (!cards.answering(requestId)) continue
        const row = lastAnswering.get(requestId)
        if (row)
          withdrawnFrom.set(requestId, { ...row, answers: [], limit: null, noAnswerHere: null })
      }
      // ⚑ **UI-009 · a press is forgotten when its row leaves** — a look that did not answer keeps them.
      if (next !== null) {
        const listed = new Set(
          next.rows.map((one) => `${one.request.askedBy}:${one.request.requestId}`),
        )
        for (const key of [...presses.keys()]) if (!listed.has(key)) presses.delete(key)
      }
      answered.value = next
      decided.value = nextDecisions
      // ⛔ **A caller that names no walls means *nobody has looked*, not *keep the last ones***.
      // ⚠️ Carrying them over would let a band outlive the look that produced it, which is the
      // staleness `PersonsQueueView.stale` exists to disclose rather than to hide.
      walls.value = nextLimits ?? NOBODY_HAS_LOOKED_FOR_A_WALL
      // ⛔ **A caller that names no stalls means *nobody has looked*, not *keep the last ones***,
      // which is the line above's rule and not a second one.
      stalledWork.value = nextStalled ?? NOBODY_HAS_LOOKED_FOR_A_STALL
      // ⛔ **…and a caller that names no asks means *nobody has looked*** — the same rule again.
      asked.value = nextAsks ?? NOBODY_HAS_LOOKED_FOR_AN_ASK
      // ⛔ **…and one that names no work waiting on a reply** (F097), once more.
      replyOwed.value = nextOwed ?? NOBODY_HAS_LOOKED_FOR_A_REPLY
      // …and one that names no requests to register an MCP server.
      serverAsked.value = nextServerRequests ?? NOBODY_HAS_LOOKED_FOR_A_SERVER_REQUEST
      stoppedWork.value = nextStopped ?? NOBODY_HAS_LOOKED_FOR_A_STOP
      incidentsRead.value = nextIncidents ?? NOBODY_HAS_LOOKED_FOR_AN_INCIDENT
      // A refusal is forgotten when its to-do leaves the list; an answer taken stays until dismissed.
      if (next !== null) {
        const listed = new Set(todosOf(next).map((one) => one.requestId))
        listedTodos = listed
        for (const [key, one] of [...todoSaid])
          if (!listed.has(key) && !one.taken) todoSaid.delete(key)
      }
      // A press's words go with the request when a look no longer lists it.
      const stillAsked = nextServerRequests?.walked
      if (stillAsked !== undefined && stillAsked !== null) {
        const listed = new Set(stillAsked.map((one) => one.requested.requestId))
        for (const key of [...pressed.keys()]) if (!listed.has(key)) pressed.delete(key)
        for (const key of [...decidedHere]) if (!listed.has(key)) decidedHere.delete(key)
      }
      world.value = nextWorld
      looked.value = nextWorld.looked !== false
      doors = nextDoors
    },
    forget() {
      presses.clear()
      cards.clear()
      withdrawnFrom.clear()
      lastAnswering.clear()
      deciding.clear()
      pressed.clear()
      settledHere.clear()
      decidedHere.clear()
      handingBack.clear()
      handedBack.clear()
      answeringTodo.clear()
      todoSaid.clear()
      listedTodos = null
      closeGeneration += 1
      closingWork.clear()
      closedWork.clear()
      takingEntry.clear()
      entrySaid.clear()
      answered.value = null
      decided.value = null
      walls.value = NOBODY_HAS_LOOKED_FOR_A_WALL
      stalledWork.value = NOBODY_HAS_LOOKED_FOR_A_STALL
      asked.value = NOBODY_HAS_LOOKED_FOR_AN_ASK
      replyOwed.value = NOBODY_HAS_LOOKED_FOR_A_REPLY
      serverAsked.value = NOBODY_HAS_LOOKED_FOR_A_SERVER_REQUEST
      stoppedWork.value = NOBODY_HAS_LOOKED_FOR_A_STOP
      incidentsRead.value = NOBODY_HAS_LOOKED_FOR_AN_INCIDENT
      world.value = NOTHING_LOOKED_AT_YET
      looked.value = false
      doors = null
    },
  }
}

/** The window's one person's queue. */
const shared = createPersonsQueue()

export function usePersonsQueue(): PersonsQueue {
  return shared
}
