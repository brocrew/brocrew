import type { WhatEachConversationIsWaitingOn } from '../../../shared/task-contracts'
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
import { useQueueReading } from './useQueueReading'
import { limitsReadCadence, type PersonsQueue } from '../lib/persons-queue'
import { theWaitIn, theWorkIn, whoItOwesIn } from '../lib/conversation-waits'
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

  const queueReading = useQueueReading()
  const { pendingCards, queueLooked } = queueReading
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
   * Scheduled looks read limits on their own slower cadence; an explicit look reads at once.
   * A skipped look leaves the last state untouched.
   */
  const limitsDisplay = ref<LimitsDisplayState>({ status: 'updating', reading: null })
  const limitsLane = limitsDisplayLane((state) => (limitsDisplay.value = state))
  let actionableReadsClosed = false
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
    if (actionableReadsClosed) return
    queueReading.take(answer !== null && !('refused' in answer) ? answer : null)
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
    ...queueReading,
    conversationWaits,
    needsYou,
    pressedWhereNobodyHolds,
    waitingHere,
    answered,
    homeNeedsYou,
    waitingCount,
    clock,
    limitsDisplay,
    limitsLane,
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
