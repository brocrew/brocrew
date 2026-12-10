import { closeWorkSays } from '../lib/close-work'
import {
  computed,
  nextTick,
  onScopeDispose,
  provide,
  reactive,
  shallowRef,
  watch,
  watchEffect,
  type Ref,
} from 'vue'
import type { TranscriptTarget } from '../../../shared/transcript-target'
import { cardJump } from './useCardJump'
import type { AnswerAck, UserInputResponse } from '../../../shared/runtime-ipc'
import { type AgentStore } from '../lib/agent-store'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import { readableError } from '../lib/session-record'
import {
  answerFor,
  cardsNotHeldHere,
  OPEN_REQUEST_MISSED,
  type AttentionDecision,
  type AttentionRequest,
} from '../lib/attention'
import { type PersonsQueue, type PersonsQueueRow } from '../lib/persons-queue'
import { OPEN_BRIEF_MISSED } from '../lib/outgoing-card'
import type { SessionStore } from '../lib/session-store'
import type CanonicalDocumentOverlay from '../components/CanonicalDocumentOverlay.vue'
import type ConversationPane from '../components/ConversationPane.vue'
import type SideRail from '../components/SideRail.vue'
import type { useRuntimeAttention } from './useRuntimeAttention'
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
    stalledWork,
    stoppedWork,
    workIncidents,
    instructionAsks,
    mcpServerRequests,
    lastLookAnswered,
    queueLooked,
    lastStallLookAnswered,
    lastStopLookAnswered,
    lastIncidentLookAnswered,
    lastAskLookAnswered,
    lastServerRequestLookAnswered,
    lookForWhatIsYours,
  } = attention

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

  /**
   * An array; each reader builds its own Set, so the prop is easy to construct in a render test.
   */
  const heldHere = computed<readonly string[]>(() =>
    store.live.value.map((record) => record.sessionId),
  )

  /** The cards of queue rows in conversations this window does not hold, as the host read them. */
  const nobodyHolds = computed(() =>
    cardsNotHeldHere(
      decided.value?.rows ?? [],
      pendingCards.value,
      new Set(heldHere.value),
      (key) => pressedWhereNobodyHolds.value.get(key),
      agentHeadingFor,
    ),
  )

  /** Whether the host still lists the card, as a queue decision or as a pending card. */
  const stillAsked = (): Set<string> =>
    new Set([
      ...(decided.value?.rows ?? []).map(
        (one) => `${one.request.askedBy}:${one.request.requestId}`,
      ),
      ...pendingCards.value.map((card) => `${card.sessionId}:${card.asked.id}`),
    ])

  watch([decided, pendingCards], () => {
    const listed = stillAsked()
    for (const key of [...pressedWhereNobodyHolds.value.keys()]) {
      if (!listed.has(key)) pressedWhereNobodyHolds.value.delete(key)
    }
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
      { walked: stalledWork.value, lastLookAnswered: lastStallLookAnswered.value },
      {
        walked: instructionAsks.value,
        lastLookAnswered: lastAskLookAnswered.value,
        nameOf: agentHeadingFor,
      },
      {
        walked: mcpServerRequests.value,
        lastLookAnswered: lastServerRequestLookAnswered.value,
        nameOf: agentHeadingFor,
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
    )
  })

  /** Re-finds the live card at press time, because queue rows can lag store.live. */
  function settleFromTheQueue(row: PersonsQueueRow, decision: AttentionDecision): void {
    const live = needsYou.value.find((request) => request.key === row.key)
    if (live === undefined && nobodyHolds.value.has(row.key)) {
      void answerWhereNobodyHolds(row, decision)
      return
    }
    if (live === undefined) {
      say('Card gone. Open the conversation to answer.')
      return
    }
    decideFromOverview(live, decision)
  }

  /**
   * A second press while one is sent does nothing. Refusal words stay on the row while it is
   * still listed; otherwise they are said.
   */
  async function answerWhereNobodyHolds(
    row: Pick<PersonsQueueRow, 'key' | 'sessionId' | 'requestId'>,
    decision: AttentionDecision,
  ): Promise<void> {
    if (pressedWhereNobodyHolds.value.get(row.key)?.sent === true) return
    pressedWhereNobodyHolds.value.set(row.key, { sent: true, refused: null })
    const answer = answerFor(decision)
    const said =
      'permission' in answer
        ? await store.respondPermission(row.sessionId, row.requestId, answer.permission)
        : await store.respondUserInput(row.sessionId, row.requestId, answer.userInput)
    await lookForWhatIsYours()
    if (said === null) return
    const stillListed = !lastLookAnswered.value.decisions || stillAsked().has(row.key)
    if (stillListed) {
      pressedWhereNobodyHolds.value.set(row.key, { sent: false, refused: said })
      return
    }
    pressedWhereNobodyHolds.value.delete(row.key)
    say(said)
  }

  /**
   * row.sessionId is the asking conversation. Refusal words return to the card only while the
   * question may still be listed; otherwise they are said.
   */
  async function answerFromTheQueue(
    row: PersonsQueueRow,
    response: UserInputResponse,
  ): Promise<string | null> {
    let taken = false
    const said = await store.respondUserInput(row.sessionId, row.requestId, response, () => {
      taken = true
    })
    await lookForWhatIsYours('action')
    if (said === null) return null
    // Taken but kept for later: its note is said, not returned as a refusal.
    if (taken) {
      say(said)
      return null
    }
    const stillListed =
      !lastLookAnswered.value.questions ||
      (escalated.value?.rows ?? []).some(
        (one) => `${one.request.askedBy}:${one.request.requestId}` === row.key,
      )
    if (stillListed) return said
    say(said)
    return null
  }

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

  /** False for a card drawn from the host's list: this window's transcript does not have it. */
  const holdsTheCard = (request: AttentionRequest): boolean =>
    store.get(request.sessionId)?.control.requestItems.has(request.requestId) === true

  /** The host checks control on the way in. */
  function decideFromOverview(request: AttentionRequest, decision: AttentionDecision): void {
    if (!holdsTheCard(request)) {
      void answerWhereNobodyHolds(request, decision)
      return
    }
    // request.sessionId, not the active conversation: the card may be in another one.
    const answer = answerFor(decision)
    if ('permission' in answer) {
      void store.respondPermission(request.sessionId, request.requestId, answer.permission)
      return
    }
    void store.respondUserInput(request.sessionId, request.requestId, answer.userInput)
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
