import { ref } from 'vue'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { PersonsQueue } from '../../../shared/persons-published'
import type {
  LedgerWalk,
  PendingCard,
  PersonsDecision,
  PersonsQuestion,
} from '../../../shared/question-contracts'
import type { StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import type { WorkIncident } from '../../../shared/work-incidents'
import type { PersonsQueueWorld } from '../lib/persons-queue-rows'

/**
 * The person's queue as the last reads left it, on every screen that shows it. A part a read
 * leaves out, or a refused read, keeps that part's last answer, so a failure doesn't blank the
 * list; each flag says whether the last read answered that part in full, so the list can say it
 * may be out of date.
 */
export function useQueueReading() {
  /** The cards the host holds: all a screen has before, or without, their transcripts. */
  const pendingCards = ref<readonly PendingCard[]>([])
  /** Not gated on this screen's conversations: the asker is usually a child no screen holds. */
  const escalated = ref<LedgerWalk<PersonsQuestion> | null>(null)
  const decided = ref<LedgerWalk<PersonsDecision> | null>(null)
  /** True before any look: `stale` means a read that used to answer has stopped. */
  const lastLookAnswered = ref<PersonsQueueWorld['lastLookAnswered']>({
    questions: true,
    decisions: true,
  })
  const queueLooked = ref(false)
  const stalledWork = ref<LedgerWalk<StalledWork> | null>(null)
  const lastStallLookAnswered = ref(true)
  const stoppedWork = ref<LedgerWalk<StoppedWorkForAPerson> | null>(null)
  const lastStopLookAnswered = ref(true)
  const workIncidents = ref<LedgerWalk<WorkIncident> | null>(null)
  const lastIncidentLookAnswered = ref(true)
  const instructionAsks = ref<readonly InstructionAskWaiting[] | null>(null)
  const lastAskLookAnswered = ref(true)
  const mcpServerRequests = ref<readonly McpServerRequestForAPerson[] | null>(null)
  const lastServerRequestLookAnswered = ref(true)

  /** Folds one read in; `null` is a read that refused. */
  function take(queue: PersonsQueue | null): void {
    const questions = queue?.questions ?? null
    const decisions = queue?.decisions ?? null
    const stalls = queue?.stalled ?? null
    const asks = queue?.instructionAsks?.rows ?? null
    const serverAsks = queue?.mcpServerRequests?.rows ?? null
    const stops = queue?.stopped ?? null
    const incidents = queue?.incidents ?? null
    if (questions !== null) escalated.value = questions
    if (decisions !== null) decided.value = decisions
    if (queue?.pendingCards != null) pendingCards.value = queue.pendingCards
    // A null read keeps the list's last answer; each flag says if this look answered in full.
    if (stalls !== null) stalledWork.value = stalls
    lastStallLookAnswered.value = stalls !== null && queue!.published.covers.stalled.complete
    if (asks !== null) instructionAsks.value = asks
    lastAskLookAnswered.value = asks !== null && queue!.published.covers.instructionAsks.complete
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

  /** The lists after the limits in `persons.supply`, each with whether its last read answered. */
  const lists = (nameOf: (slug: string) => string) =>
    [
      { walked: stalledWork.value, lastLookAnswered: lastStallLookAnswered.value },
      {
        walked: instructionAsks.value,
        lastLookAnswered: lastAskLookAnswered.value,
        nameOf,
      },
      {
        walked: mcpServerRequests.value,
        lastLookAnswered: lastServerRequestLookAnswered.value,
        nameOf,
      },
      { walked: stoppedWork.value, lastLookAnswered: lastStopLookAnswered.value },
      {
        incidents: workIncidents.value?.rows ?? null,
        lastLookAnswered: lastIncidentLookAnswered.value,
        rowsUnread: workIncidents.value?.rowsUnread ?? 0,
        ...(workIncidents.value?.ledgersSkipped === undefined
          ? {}
          : { ledgersSkipped: workIncidents.value.ledgersSkipped }),
      },
    ] as const

  return {
    pendingCards,
    escalated,
    decided,
    lastLookAnswered,
    queueLooked,
    stalledWork,
    lastStallLookAnswered,
    stoppedWork,
    lastStopLookAnswered,
    workIncidents,
    lastIncidentLookAnswered,
    instructionAsks,
    lastAskLookAnswered,
    mcpServerRequests,
    lastServerRequestLookAnswered,
    take,
    lists,
  }
}
