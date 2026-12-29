import { computed, type ComputedRef } from 'vue'
import type { AgentState } from '../../../shared/agent-state-contracts'
import { scheduleHeld, somethingRunning } from '../../../shared/agent-state'
import {
  activityLine,
  facetsOfState,
  forAPerson,
  needingFor,
  parkedOnAnotherAnswer,
  sessionFacets,
  stateForRecord,
  facetsForRecord,
  type SessionFacetInput,
} from '../lib/agent-state'
import { whoItOwesIn } from '../lib/conversation-waits'
import {
  lastReportAt,
  turnsTakenWithoutThisWindow,
  whoIsIn,
  type SessionRecord,
} from '../lib/session-record'
import { planAwaitsAGoAhead, startWordsFor } from '../lib/plan-mode'
import type { SessionPanel } from '../lib/session-panel'
import { providerLimitDisplay } from '../lib/provider-limit-status'
import { useMinuteClock } from './useMinuteClock'
import { useStillThinking } from '../lib/still-thinking'
import type { ConversationPaneProps } from '../lib/conversation-pane-props'

export function usePaneAgentState(
  props: Pick<
    ConversationPaneProps,
    'heldWork' | 'identities' | 'launching' | 'listedState' | 'providerBlock' | 'record' | 'waiting'
  >,
  control: ComputedRef<SessionRecord['control']>,
  panel: ComputedRef<SessionPanel>,
) {
  const who = computed(() => ownAgent.value ?? 'Assistant')

  /**
   * `null` until the session has meta. Cards get the `null` and use their own
   * fallback ("this conversation"), not `who`'s "Assistant".
   */
  const ownAgent = computed((): string | null => {
    const meta = props.record.meta
    if (!meta) return null
    return whoIsIn(meta, props.identities ?? null)
  })

  /**
   * False until the host has described the session, so the go-ahead bar stays
   * hidden while the session opens.
   */
  const needsGoAhead = computed(() => props.record.meta?.planNeedsGoAhead ?? false)

  /** Whether there is a plan to start work on; leaving planning needs none. */
  const planIsHere = computed(() => planAwaitsAGoAhead(props.record))

  /** The words for starting work, once there is a plan or an answer to start on. */
  const startWords = computed(() => startWordsFor(props.record))

  /** Leaves out the cards routed to another conversation; that one answers them. */
  const cardsForAPerson = computed(() =>
    forAPerson(
      { permissions: panel.value.permissions.length, questions: panel.value.questions.length },
      control.value.routedAway,
    ),
  )

  /**
   * `needing` also covers a plan waiting for a go-ahead; `panel.waiting` counts
   * only permissions and questions, the two that block.
   */
  const facetInput = computed<SessionFacetInput>(() => ({
    phase: props.record.phase,
    status: control.value.status,
    activity: control.value.activity,
    streaming: control.value.streamingId !== null,
    liveness: props.record.meta?.liveness.state ?? null,
    needing: needingFor({
      ...cardsForAPerson.value,
      planNeedsGoAhead: planIsHere.value,
    }),
    parkedOnAnotherAnswer: parkedOnAnotherAnswer(cardsForAPerson.value, control.value.routedAway),
    detached: somethingRunning(control.value.background),
    // Kept apart from `detached`: a conversation can hold a cron with nothing running.
    scheduled: scheduleHeld(control.value.schedule),
    waiting: props.waiting ?? undefined,
    work: props.heldWork ?? undefined,
    owes: whoItOwesIn(props.listedState),
  }))

  /**
   * A recorded view with no state of its own shows the host's listed state, so
   * its plate matches its row in the list.
   */
  const hostSays = computed((): AgentState | null =>
    props.record.phase === 'recorded' && props.record.agentState === undefined
      ? (props.listedState ?? null)
      : null,
  )

  const agentFacets = computed(() => ({
    ...(hostSays.value === null
      ? facetsForRecord(props.record, sessionFacets(facetInput.value), props.listedState)
      : // What it needs a person for is this view's own to say: the cards it holds open.
        facetsOfState(hostSays.value, sessionFacets(facetInput.value).needing)),
    // A pending launch is current even while the transcript still shows the previous turn.
    ...(props.launching === true ? { being: 'starting' as const } : {}),
  }))

  const takenWithoutThisWindow = computed(() => turnsTakenWithoutThisWindow(props.record))

  const settingsFixed = computed(
    () => props.record.phase === 'recorded' && props.record.meta?.settingsFixed !== false,
  )

  const agentState = computed(
    () => hostSays.value ?? stateForRecord(props.record, props.listedState),
  )

  const limitMinute = useMinuteClock()
  const stillThinking = useStillThinking(() => {
    const said = props.record.meta?.liveness
    return said?.state === 'silent' && said.thinking === true ? said.since : null
  })
  const providerLimit = computed(() =>
    providerLimitDisplay(
      props.providerBlock !== undefined ? props.providerBlock : props.record.meta,
      agentFacets.value.needing === 'permission' ||
        agentFacets.value.needing === 'question' ||
        agentFacets.value.waiting === 'waiting-on-a-person'
        ? { is: 'needs-you' }
        : agentState.value,
      limitMinute.value,
    ),
  )
  // What it was doing as the link to its server was lost isn't known to go on.
  const activity = computed(() =>
    agentState.value?.is === 'disconnected' || props.record.meta?.liveness.state === 'disconnected'
      ? null
      : activityLine(facetInput.value),
  )

  const lastReport = computed<number | null>(() => lastReportAt(props.record))

  /**
   * Includes the text, not just presence: a long tool name wraps the pill onto a
   * second line and changes its height.
   */
  const activityFootprint = computed(() => {
    const line = activity.value
    return line ? `${line.doing}:${line.detail ?? ''}` : ''
  })

  /**
   * TranscriptView adds this to its stick-to-bottom signal: the pill and the
   * no-answer line sit beside its scroll container and change its height.
   */
  const paneFootprint = computed(
    () => `${activityFootprint.value}|${props.record.unanswered > 0 ? 'unanswered' : ''}`,
  )

  return {
    who,
    ownAgent,
    needsGoAhead,
    planIsHere,
    startWords,
    cardsForAPerson,
    facetInput,
    hostSays,
    agentFacets,
    takenWithoutThisWindow,
    settingsFixed,
    agentState,
    limitMinute,
    stillThinking,
    providerLimit,
    activity,
    lastReport,
    activityFootprint,
    paneFootprint,
  }
}
