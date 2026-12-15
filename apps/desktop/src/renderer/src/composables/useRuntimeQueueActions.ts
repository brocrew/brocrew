import { closeWorkSays } from '../lib/close-work'
import { nextTick, onScopeDispose, provide, reactive, shallowRef, watchEffect, type Ref } from 'vue'
import type { TranscriptTarget } from '../../../shared/transcript-target'
import { cardJump } from './useCardJump'
import type { AnswerAck } from '../../../shared/runtime-ipc'
import { type AgentStore } from '../lib/agent-store'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import { readableError } from '../lib/session-record'
import { OPEN_REQUEST_MISSED, type AttentionRequest } from '../lib/attention'
import { type PersonsQueue, type PersonsQueueRow } from '../lib/persons-queue'
import { OPEN_BRIEF_MISSED } from '../lib/outgoing-card'
import type { SessionStore } from '../lib/session-store'
import type CanonicalDocumentOverlay from '../components/CanonicalDocumentOverlay.vue'
import type ConversationPane from '../components/ConversationPane.vue'
import type SideRail from '../components/SideRail.vue'
import type { useRuntimeAttention } from './useRuntimeAttention'
import { useQueueAnswers } from './useQueueAnswers'
import type { screenFacts } from './useWhoCalledWhom'

export function useRuntimeQueueActions({
  attention,
  castFacts,
  store,
  agentStore,
  persons,
  rail,
  pane,
  todoDocument,
  runtime,
  agentHeadingFor,
  openConversation,
  conversationOpenerFromHere,
  onScreenNow,
  stayAtThisNavigation,
  say,
  takeBackForAPerson,
  moveRequest,
  answerATodo,
}: {
  attention: ReturnType<typeof useRuntimeAttention>
  castFacts: ReturnType<typeof screenFacts>
  store: SessionStore
  agentStore: AgentStore
  persons: PersonsQueue
  rail: Ref<InstanceType<typeof SideRail> | null>
  pane: Ref<InstanceType<typeof ConversationPane> | null>
  todoDocument: Ref<InstanceType<typeof CanonicalDocumentOverlay> | null>
  runtime: () => ClientScreenApi
  agentHeadingFor: (profileSlug: string) => string
  openConversation: (sessionId: string, stillHere?: () => boolean) => Promise<boolean>
  conversationOpenerFromHere: () => (sessionId: string, current: () => boolean) => Promise<boolean>
  onScreenNow: Readonly<Ref<string | null>>
  stayAtThisNavigation: () => () => boolean
  say: (message: string) => void
  takeBackForAPerson: (piece: string) => Promise<string>
  moveRequest: (
    sessionId: string,
    requestId: string,
    decision: 'move' | 'here',
  ) => Promise<string | null>
  answerATodo: (
    sessionId: string,
    request: string,
    done: boolean,
    note: string,
  ) => Promise<string | null | { readonly kept: string }>
}) {
  const {
    needsYou,
    pendingCards,
    pressedWhereNobodyHolds,
    answered,
    clock,
    escalated,
    decided,
    limitsDisplay,
    instructionAsks,
    lastLookAnswered,
    queueLooked,
    lookForWhatIsYours,
  } = attention
  const { heldHere, nobodyHolds, settleFromTheQueue, answerFromTheQueue, decideFromOverview } =
    useQueueAnswers({
      store: () => store,
      needsYou,
      pendingCards,
      decided,
      escalated,
      pressed: pressedWhereNobodyHolds,
      lastLookAnswered,
      nameOf: agentHeadingFor,
      look: lookForWhatIsYours,
      say,
    })

  const pendingJumps = reactive(new Set<string>())
  const destinationLoad = shallowRef<{
    sessionId: string
    kind: TranscriptTarget['kind']
    current: () => boolean
  } | null>(null)
  const jumpKey = (sessionId: string, target: TranscriptTarget): string =>
    JSON.stringify([
      sessionId,
      target.kind,
      target.kind === 'brief' ? target.label : target.requestId,
    ])
  let lastJump = 0
  onScopeDispose(() => {
    lastJump++
  })

  async function goToCard(sessionId: string, target: TranscriptTarget): Promise<void> {
    const key = jumpKey(sessionId, target)
    if (pendingJumps.has(key)) return
    const jump = ++lastJump
    destinationLoad.value = null
    pendingJumps.add(key)
    try {
      const opensConversation = onScreenNow.value !== sessionId || pane.value === null
      if (opensConversation) {
        if (!(await conversationOpenerFromHere()(sessionId, () => jump === lastJump))) return
      }
      if (jump !== lastJump || onScreenNow.value !== sessionId) return
      const stillHere = stayAtThisNavigation()
      const current = () => jump === lastJump && stillHere()
      if (opensConversation) destinationLoad.value = { sessionId, kind: target.kind, current }
      const result = await store.ensureTargetWindow(sessionId, target, current)
      if (result === null || !current()) return
      await nextTick()
      if (!current()) return
      if (typeof result === 'object' && pane.value?.focus(result.itemId, 'instant')) return
      if (result === 'read-failed') {
        const card = target.kind === 'brief' ? 'brief' : 'question'
        say(`Couldn’t load that ${card}.`)
      } else {
        say(target.kind === 'brief' ? OPEN_BRIEF_MISSED : OPEN_REQUEST_MISSED)
      }
    } finally {
      pendingJumps.delete(key)
      if (jump === lastJump) destinationLoad.value = null
    }
  }

  provide(cardJump, {
    go: goToCard,
    loading: (sessionId, target) => pendingJumps.has(jumpKey(sessionId, target)),
    atDestination(sessionId) {
      const load = destinationLoad.value
      return load?.sessionId === sessionId && load.current() ? load.kind : undefined
    },
    cancel() {
      lastJump++
      destinationLoad.value = null
    },
  })

  /** Cast cards read the rail's words rather than deriving their own, so the two agree. */
  watchEffect(() => {
    castFacts.update({ railSays: rail.value?.says ?? null })
  })

  async function goToTheWork(sessionId: string, briefOf?: string): Promise<void> {
    if (briefOf === undefined) await openConversation(sessionId)
    else await goToCard(sessionId, { kind: 'brief', label: briefOf })
  }

  /** Every list goes in one supply call, so the queue's parts update together. */
  watchEffect(() => {
    persons.supply(
      escalated.value,
      decided.value,
      {
        held: new Set(heldHere.value),
        // The live row itself, so a queue row can offer the card's own answers.
        answerable: new Map(needsYou.value.map((request) => [request.key, request])),
        nobodyHolds: nobodyHolds.value,
        // So a row just answered here says so instead of sending the person to a card that is over.
        answeredFromHere: answered.value,
        now: clock.value,
        lastLookAnswered: lastLookAnswered.value,
        looked: queueLooked.value,
      },
      {
        travel: (row) =>
          void goToCard(row.sessionId, { kind: 'question', requestId: row.requestId }),
        settle: (row, decision) => settleFromTheQueue(row, decision),
        answer: (row, response) => answerFromTheQueue(row, response),
        move: (row, decision) => moveRequest(row.sessionId, row.requestId, decision),
        takeOver: (row) => void takeOverForTheQueue(row),
        open: (sessionId) => void goToTheWork(sessionId),
        decideInstruction: (askId, approve) => void decideInstructionAsk(askId, approve),
        decideMcpServerRequest: (requestId, approve) => decideAServerRequest(requestId, approve),
        answerTodo: (sessionId, request, done, note) => answerATodo(sessionId, request, done, note),
        openFile: (resource) => void todoDocument.value?.open(resource),
        closeWork: async (piece) => {
          try {
            const result = await runtime().closeWork({ piece })
            void lookForWhatIsYours()
            return closeWorkSays(result)
          } catch (cause) {
            return { ok: false, said: readableError(cause) }
          }
        },
        handBack: async (label) => {
          const said = await takeBackForAPerson(label)
          void lookForWhatIsYours()
          return said
        },
      },
      {
        walked: limitsDisplay.value.reading?.walked ?? null,
        lastLookAnswered: limitsDisplay.value.status === 'ready',
        display: limitsDisplay.value,
      },
      ...attention.lists(agentHeadingFor),
    )
  })

  /** Drops the ask locally when taken or no longer open, since a refused look would keep it. */
  async function decideInstructionAsk(askId: string, approve: boolean): Promise<void> {
    const ack = await agentStore.decideInstruction(askId, approve)
    if (ack.outcome === 'refused') say(ack.reason)
    if (ack.outcome === 'taken' || !ack.stillOpen)
      instructionAsks.value =
        instructionAsks.value?.filter((one) => one.asked.askId !== askId) ?? null
    await lookForWhatIsYours()
  }

  /** Waits for one refresh attempt of the queue before the answer reaches the card. */
  async function decideAServerRequest(requestId: string, approve: boolean): Promise<AnswerAck> {
    const ack = await agentStore.decideMcpServerRequest(requestId, approve)
    await lookForWhatIsYours()
    return ack
  }

  /**
   * Claims without navigating; once the conversation is in store.live the row gains its answers.
   */
  async function takeOverForTheQueue(row: PersonsQueueRow): Promise<void> {
    try {
      await store.claim(row.sessionId)
    } catch (cause: unknown) {
      say(readableError(cause))
    }
  }

  function openRequest(request: AttentionRequest): void {
    void goToCard(request.sessionId, { kind: 'question', requestId: request.requestId })
  }

  return {
    goToTheWork,
    openRequest,
    decideFromOverview,
    heldHere,
  }
}
