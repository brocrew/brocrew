import type { PersonsQuestionsRead } from '../../../shared/persons-questions-read'
import { listsOnlyBehind } from './lists-behind'
import type {
  LedgerWalk,
  PersonsDecision,
  PersonsQuestion,
} from '../../../shared/question-contracts'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import { computed, reactive, ref, type Ref } from 'vue'
import type { StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import type { WaitingOnWhoWrote } from '../../../shared/waiting-on-who-wrote'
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
import type { QueuePress } from './question-card'
import { createCardDrafts } from './card-drafts'
import { createEndedCards } from './ended-cards'
import { namesakesIn, type PersonsQueueWorld } from './persons-queue-rows'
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

// The queue's tick while the window is visible.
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

/** How many settled server-request cards a window keeps; older ones drop. */
const SETTLED_CARDS_KEPT = 10

/**
 * Before any look `lastLookAnswered` is true: nothing has stopped answering yet, so nothing is
 * drawn.
 */
const NOBODY_HAS_LOOKED_FOR_A_WALL = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<ProviderLimitSeen> | null; lastLookAnswered: boolean }

const NOBODY_HAS_LOOKED_FOR_A_STALL = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<StalledWork> | null; lastLookAnswered: boolean }

const NOBODY_HAS_LOOKED_FOR_AN_ASK = {
  walked: null,
  lastLookAnswered: true,
  nameOf: (slug: string) => slug,
} as const satisfies {
  walked: readonly InstructionAskWaiting[] | null
  lastLookAnswered: boolean
  nameOf: (slug: string) => string
}

const NOBODY_HAS_LOOKED_FOR_A_REPLY = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<WaitingOnWhoWrote> | null; lastLookAnswered: boolean }

const NOBODY_HAS_LOOKED_FOR_AN_INCIDENT: IncidentsRead = { incidents: null, lastLookAnswered: true }

const NOBODY_HAS_LOOKED_FOR_A_STOP = {
  walked: null,
  lastLookAnswered: true,
} as const satisfies { walked: LedgerWalk<StoppedWorkForAPerson> | null; lastLookAnswered: boolean }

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
  answeredFromHere: new Set<string>(),
  now: 0,
  lastLookAnswered: { questions: true, decisions: true },
}

export function createPersonsQueue(): PersonsQueue {
  const answered: Ref<PersonsQuestionsRead<PersonsQuestion> | null> = ref(null)
  const decided: Ref<LedgerWalk<PersonsDecision> | null> = ref(null)
  // One ref, so its rows and `lastLookAnswered` come from the same look.
  const walls = ref<{
    walked: LedgerWalk<ProviderLimitSeen> | null
    lastLookAnswered: boolean
    display?: LimitsDisplayState
  }>(NOBODY_HAS_LOOKED_FOR_A_WALL)
  const stalledWork = ref<{
    walked: LedgerWalk<StalledWork> | null
    lastLookAnswered: boolean
  }>(NOBODY_HAS_LOOKED_FOR_A_STALL)
  const asked = ref<{
    walked: readonly InstructionAskWaiting[] | null
    lastLookAnswered: boolean
    nameOf: (slug: string) => string
  }>(NOBODY_HAS_LOOKED_FOR_AN_ASK)
  const replyOwed = ref<{
    walked: LedgerWalk<WaitingOnWhoWrote> | null
    lastLookAnswered: boolean
  }>(NOBODY_HAS_LOOKED_FOR_A_REPLY)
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
  const presses = reactive(new Map<string, QueuePress>())
  const cards = createCardDrafts()
  const ended = createEndedCards(cards)
  // The requests to register an MCP server whose press has not been answered yet, the words for a
  // press that left one waiting, and the ones decided here.
  const deciding = reactive(new Set<string>())
  const pressed = reactive(new Map<string, string>())
  const settledHere = reactive(new Map<string, McpServerRequestSettledHere>())
  // Requests decided here, kept until a look stops listing them, so a dismissed card or a kept
  // stale list does not bring the row back.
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
  const cardRows = computed(() => ended.questionRows(view.value?.rows ?? [], world.value.now))
  const limits = computed(() =>
    providerLimitsView(
      walls.value.walked,
      walls.value.lastLookAnswered,
      world.value.now,
      walls.value.display,
    ),
  )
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
    return ended.todoCards([...listed, ...kept], world.value.now)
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
      asks.value?.partial === true ||
      asks.value?.stale === true ||
      serverRequests.value?.partial === true ||
      serverRequests.value?.stale === true ||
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
    listsBehind: computed(() => listsOnlyBehind(world.value.lastLookAnswered.covers)),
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
      // Taken: it stays sending until a look drops the row. Not taken: the host's words, and the
      // card opens again.
      if (said !== null) presses.set(row.key, { is: 'refused', said })
    },
    async move(row, decision) {
      const door = doors?.move
      if (door === undefined || presses.get(row.key)?.is === 'sending') return
      presses.set(row.key, { is: 'sending' })
      const said = await door(row, decision)
      if (said !== null) presses.set(row.key, { is: 'refused', said })
    },
    presses,
    typedAnswers: cards.typedAnswers,
    cardRows,
    endedQuestions: ended.questionEndings,
    closeEnded(requestId) {
      // A to-do answer still on its way would draw the closed card again.
      answeringTodo.delete(requestId)
      todoSaid.delete(requestId)
      ended.close(requestId)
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
      ended.remember(view.value?.rows ?? [], workWaits.value.todos.rows)
      ended.end(next?.ended ?? [])
      // A press goes when its row leaves the list.
      if (next !== null) {
        const listed = new Set(
          next.rows.map((one) => `${one.request.askedBy}:${one.request.requestId}`),
        )
        for (const key of [...presses.keys()]) if (!listed.has(key)) presses.delete(key)
      }
      answered.value = next
      decided.value = nextDecisions
      // An absent read means nobody has looked; the last one is not carried over.
      walls.value = nextLimits ?? NOBODY_HAS_LOOKED_FOR_A_WALL
      stalledWork.value = nextStalled ?? NOBODY_HAS_LOOKED_FOR_A_STALL
      asked.value = nextAsks ?? NOBODY_HAS_LOOKED_FOR_AN_ASK
      replyOwed.value = nextOwed ?? NOBODY_HAS_LOOKED_FOR_A_REPLY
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
      ended.clear()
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
