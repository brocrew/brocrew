import type { WhatEachConversationIsWaitingOn } from '../../../shared/task-contracts'
import type { PersonsQueueWorld } from '../lib/persons-queue-rows'
import type {
  LedgerWalk,
  PendingCard,
  PersonsDecision,
  PersonsQuestion,
} from '../../../shared/question-contracts'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import type { AgentStore } from '../lib/agent-store'
import { owedHere } from '../lib/owed-here'
import type { ClientDesktopApi } from '../../../shared/client-api'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { limitsDisplayLane, type LimitsDisplayState } from '../lib/limits-display'
import { recordFacets, standingWord, stateForRecord } from '../lib/agent-state'
import {
  answeredFromHere,
  attentionQueue,
  listedNowhereElse,
  withThePendingCards,
  type AttentionRequest,
  type CardPress,
} from '../lib/attention'
import { homeAttention } from '../lib/home-attention'
import { useWaitingCount } from './useWaitingCount'
import { limitsReadCadence, type PersonsQueue } from '../lib/persons-queue'
import { theWaitIn, theWorkIn, whoItOwesIn } from '../lib/conversation-waits'
import type { StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import type { WorkIncident } from '../../../shared/work-incidents'
import type { WaitingOnWhoWrote } from '../../../shared/waiting-on-who-wrote'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { SessionStore } from '../lib/session-store'
import type SideRail from '../components/SideRail.vue'

export function useRuntimeAttention({
  store,
  agentStore,
  persons,
  rail,
  agentHeadingFor,
  desktop,
}: {
  store: SessionStore
  agentStore: AgentStore
  persons: PersonsQueue
  rail: Ref<InstanceType<typeof SideRail> | null>
  agentHeadingFor: (profileSlug: string) => string
  desktop: ClientDesktopApi
}) {
  /** `null` means not read yet. */
  const conversationWaits = ref<WhatEachConversationIsWaitingOn | null>(null)

  /** The cards the host holds: all a window has before, or without, their transcripts. */
  const pendingCards = ref<readonly PendingCard[]>([])
  /**
   * This window's last press on a card whose conversation it does not hold, by row key: sent until
   * the card leaves the list, or the host's words when the answer was not taken.
   */
  const pressedWhereNobodyHolds = ref(new Map<string, CardPress>())

  /** Built from the same inputs as the rail's rows (useRailRows), so a card's standing matches. */
  const needsYou = computed<AttentionRequest[]>(() => {
    const here = attentionQueue(
      store.live.value,
      (record) => {
        const facets = recordFacets(
          record,
          theWaitIn(conversationWaits.value, record.sessionId),
          theWorkIn(conversationWaits.value, record.sessionId),
          whoItOwesIn(rail.value?.listedOf(record.sessionId)?.state),
        )
        return standingWord(facets, stateForRecord(record))
      },
      agentHeadingFor,
    )
    return withThePendingCards(
      here,
      pendingCards.value,
      (sessionId, requestId) => store.get(sessionId)?.control.requestItems.has(requestId) === true,
      (key) => pressedWhereNobodyHolds.value.get(key),
      agentHeadingFor,
    )
  })

  /**
   * Only unrouted cards: a routed one is its parent's to answer or is in the person's queue.
   * needsYou stays whole because the queue rows take their answers from it.
   */
  const waitingHere = computed(() => listedNowhereElse(needsYou.value))

  /**
   * Covers the gap between a press and the next list read, so an answered row isn't asked again.
   */
  const answered = computed(() => answeredFromHere(store.live.value))

  /**
   * The main process's count: the rail badge and the page header total use it; rows use local
   * reads.
   */
  const waitingCount = useWaitingCount(desktop.waitingCount)

  /**
   * Built as WaitingOnYou builds it when not handed one. Pass every input: all but `requests`
   * are optional, so leaving one off still compiles.
   */
  const homeNeedsYou = computed(() =>
    homeAttention({
      requests: waitingHere.value,
      onlyYou: owedHere(persons, agentStore.identities.value),
      unread: persons.mayBeShort.value,
      counted: waitingCount.value,
    }),
  )

  /**
   * Ticks each second (agoWords prints seconds under a minute), only while a row reads against it.
   */
  const clock = ref(Date.now())
  let ticking: ReturnType<typeof setInterval> | null = null
  watch(
    () =>
      needsYou.value.length > 0 ||
      (persons.view.value?.count ?? 0) > 0 ||
      (persons.limits.value?.walls.length ?? 0) > 0 ||
      (persons.waitingOnWhoWrote.value?.rows.length ?? 0) > 0 ||
      (persons.stalled.value?.rows.length ?? 0) > 0 ||
      persons.workWaits.value.incidents.rows.length > 0 ||
      persons.workWaits.value.recoveries.rows.length > 0,
    (waiting) => {
      if (waiting && ticking === null) {
        clock.value = Date.now()
        ticking = setInterval(() => (clock.value = Date.now()), 1_000)
      }
      if (!waiting && ticking !== null) {
        clearInterval(ticking)
        ticking = null
      }
    },
    { immediate: true },
  )
  onUnmounted(() => {
    if (ticking !== null) clearInterval(ticking)
  })

  /**
   * Not gated on this window's conversations: the asker is usually a child no window holds.
   * A refused read keeps the last answer, so a failure doesn't blank the list.
   */
  const escalated = ref<LedgerWalk<PersonsQuestion> | null>(null)
  const decided = ref<LedgerWalk<PersonsDecision> | null>(null)
  /** True before any look: `stale` means a read that used to answer has stopped. */
  const lastLookAnswered = ref<PersonsQueueWorld['lastLookAnswered']>({
    questions: true,
    decisions: true,
  })
  const queueLooked = ref(false)
  /**
   * Scheduled looks read limits on their own slower cadence; an explicit look reads at once.
   * A skipped look leaves the last state untouched.
   */
  const limitsDisplay = ref<LimitsDisplayState>({ status: 'updating', reading: null })
  const limitsLane = limitsDisplayLane((state) => (limitsDisplay.value = state))
  let actionableReadsClosed = false
  const stalledWork = ref<LedgerWalk<StalledWork> | null>(null)
  const lastStallLookAnswered = ref(true)
  const stoppedWork = ref<LedgerWalk<StoppedWorkForAPerson> | null>(null)
  const lastStopLookAnswered = ref(true)
  const workIncidents = ref<LedgerWalk<WorkIncident> | null>(null)
  const lastIncidentLookAnswered = ref(true)
  const instructionAsks = ref<readonly InstructionAskWaiting[] | null>(null)
  const lastAskLookAnswered = ref(true)
  /** Work whose agent answered a person and now waits on their reply. */
  const waitingOnWhoWrote = ref<LedgerWalk<WaitingOnWhoWrote> | null>(null)
  const lastReplyLookAnswered = ref(true)
  const mcpServerRequests = ref<readonly McpServerRequestForAPerson[] | null>(null)
  const lastServerRequestLookAnswered = ref(true)
  const lookAtLimits = limitsReadCadence()

  /** A usage notice looks now rather than at the next tick; notices while one is out join it. */
  let aLookAfterANotice: Promise<void> | null = null
  function lookAfterAUsageNotice(): void {
    aLookAfterANotice ??= lookForWhatIsYours().finally(() => {
      aLookAfterANotice = null
    })
  }

  let queueNoticePending = false
  function lookAfterAQueueNotice(): void {
    if (queueNoticePending || actionableReadsClosed) return
    queueNoticePending = true
    queueMicrotask(() => {
      queueNoticePending = false
      if (!actionableReadsClosed) void lookForWhatIsYours(true, true)
    })
  }

  /**
   * `scheduled` keeps limits on their own cadence and rides on a queue read in flight;
   * `notice` waits for the read spacing; 'action' waits for its own round.
   */
  async function lookForWhatIsYours(
    scheduled: boolean | 'action' = false,
    notice = false,
  ): Promise<void> {
    void refreshLimitsDisplay(scheduled === true)
    await lookAtTheQueue(notice || (scheduled === true ? 'scheduled' : scheduled || undefined))
  }

  async function lookAtTheQueueOnce(): Promise<void> {
    if (actionableReadsClosed) return
    let answer: Awaited<ReturnType<typeof store.personsQueue>>
    try {
      answer = await store.personsQueue()
    } finally {
      if (!actionableReadsClosed) queueLooked.value = true
    }
    const queue = answer !== null && !('refused' in answer) ? answer : null
    const questions = queue?.questions ?? null
    const decisions = queue?.decisions ?? null
    const stalls = queue?.stalled ?? null
    const asks = queue?.instructionAsks?.rows ?? null
    const owed = queue?.waitingOnWhoWrote ?? null
    const serverAsks = queue?.mcpServerRequests?.rows ?? null
    const stops = queue?.stopped ?? null
    const incidents = queue?.incidents ?? null
    if (actionableReadsClosed) return
    if (questions !== null) escalated.value = questions
    if (decisions !== null) decided.value = decisions
    if (queue?.pendingCards != null) pendingCards.value = queue.pendingCards
    // A null read keeps the list's last answer; each flag says if this look answered in full.
    if (stalls !== null) stalledWork.value = stalls
    lastStallLookAnswered.value = stalls !== null && queue!.published.covers.stalled.complete
    if (asks !== null) instructionAsks.value = asks
    lastAskLookAnswered.value = asks !== null && queue!.published.covers.instructionAsks.complete
    if (owed !== null) waitingOnWhoWrote.value = owed
    lastReplyLookAnswered.value =
      owed !== null && queue!.published.covers.waitingOnWhoWrote.complete
    if (serverAsks !== null) mcpServerRequests.value = serverAsks
    lastServerRequestLookAnswered.value =
      serverAsks !== null && queue!.published.covers.mcpServerRequests.complete
    if (stops !== null) stoppedWork.value = stops
    lastStopLookAnswered.value = stops !== null && queue!.published.covers.stopped.complete
    if (incidents !== null) workIncidents.value = incidents
    lastIncidentLookAnswered.value =
      incidents !== null && queue!.published.covers.incidents.complete
    // Kept answers can't show that a read refused or came back incomplete; this records it.
    lastLookAnswered.value = {
      questions: questions !== null && queue!.published.covers.questions.complete,
      decisions: decisions !== null && queue!.published.covers.decisions.complete,
      covers: queue?.published.covers,
    }
  }

  /**
   * At most one round in flight and one owed, so an older answer never lands over a newer one.
   * Spaced so a stream of notices can't keep the read worker busy.
   */
  const lookAtTheQueue = oneReadAtATime(lookAtTheQueueOnce, { spaced: true })

  async function refreshLimitsDisplay(scheduled = false): Promise<void> {
    await lookAtLimits(() => limitsLane.refresh(() => store.readLimitsDisplay()), scheduled)
  }

  /**
   * A refused read keeps the last reading rather than putting each rail row back on its live word.
   */
  async function readWhatIsWaiting(): Promise<void> {
    const reading = await store.whatEachConversationIsWaitingOn()
    if (reading !== null) conversationWaits.value = reading
  }

  return {
    conversationWaits,
    needsYou,
    pendingCards,
    pressedWhereNobodyHolds,
    waitingHere,
    answered,
    homeNeedsYou,
    waitingCount,
    clock,
    escalated,
    decided,
    lastLookAnswered,
    queueLooked,
    limitsDisplay,
    limitsLane,
    stalledWork,
    lastStallLookAnswered,
    stoppedWork,
    lastStopLookAnswered,
    workIncidents,
    lastIncidentLookAnswered,
    instructionAsks,
    lastAskLookAnswered,
    waitingOnWhoWrote,
    lastReplyLookAnswered,
    mcpServerRequests,
    lastServerRequestLookAnswered,
    lookAfterAUsageNotice,
    lookAfterAQueueNotice,
    lookForWhatIsYours,
    refreshLimitsDisplay,
    readWhatIsWaiting,
    areActionableReadsClosed: () => actionableReadsClosed,
    closeActionableReads: () => {
      actionableReadsClosed = true
    },
  }
}
