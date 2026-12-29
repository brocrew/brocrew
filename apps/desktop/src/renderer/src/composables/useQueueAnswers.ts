import { computed, watch, type Ref } from 'vue'
import type {
  LedgerWalk,
  PendingCard,
  PersonsDecision,
  PersonsQuestion,
} from '../../../shared/question-contracts'
import type { AnswerAck, UserInputResponse } from '../../../shared/runtime-ipc'
import { PERSONS_ROW_KEY } from '../../../shared/persons-published'
import {
  answerableByKey,
  answeredFromHere,
  answerFor,
  cardsNotHeldHere,
  type AttentionDecision,
  type AttentionRequest,
  type CardPress,
} from '../lib/attention'
import type { PersonsQueueRow } from '../lib/persons-queue'
import type { PersonsQueueWorld } from '../lib/persons-queue-rows'
import type { SessionStore } from '../lib/session-store'

/**
 * Answering the person's queue from any screen that shows it. A card answered elsewhere comes
 * back refused by the host: its words stay on the card while the queue still lists it, and are
 * said once it has gone, so a stale card is never answered twice and never vanishes unexplained.
 */
export function useQueueAnswers({
  store,
  needsYou,
  pendingCards,
  decided,
  escalated,
  pressed,
  lastLookAnswered,
  nameOf,
  look,
  say,
}: {
  /** The screen's session store; the phone makes a fresh one after each reconnect. */
  store: () => SessionStore | null
  needsYou: Readonly<Ref<readonly AttentionRequest[]>>
  pendingCards: Readonly<Ref<readonly PendingCard[]>>
  decided: Readonly<Ref<LedgerWalk<PersonsDecision> | null>>
  escalated: Readonly<Ref<LedgerWalk<PersonsQuestion> | null>>
  /** The last press on each card whose conversation this screen does not hold, by row key. */
  pressed: Ref<Map<string, CardPress>>
  lastLookAnswered: Readonly<Ref<PersonsQueueWorld['lastLookAnswered']>>
  nameOf: (slug: string) => string
  /** Reads the queue again; 'action' after an answer to a question. */
  look: (why?: 'action') => Promise<void>
  say: (message: string) => void
}) {
  /**
   * An array; each reader builds its own Set, so the prop is easy to construct in a render test.
   */
  const heldHere = computed<readonly string[]>(
    () => store()?.live.value.map((record) => record.sessionId) ?? [],
  )

  /** The cards of queue rows in conversations this screen does not hold, as the host read them. */
  const nobodyHolds = computed(() =>
    cardsNotHeldHere(
      decided.value?.rows ?? [],
      pendingCards.value,
      new Set(heldHere.value),
      (key) => pressed.value.get(key),
      nameOf,
    ),
  )

  /** What the queue reads from this screen; the screen adds its clock and whether it has looked. */
  const queueFacts = computed(() => ({
    held: new Set(heldHere.value),
    // The live row itself, so a queue row can offer the card's own answers.
    answerable: answerableByKey(needsYou.value),
    nobodyHolds: nobodyHolds.value,
    // So a row just answered here says so instead of sending the person to a card that is over.
    answeredFromHere: answeredFromHere(store()?.live.value ?? []),
    lastLookAnswered: lastLookAnswered.value,
  }))

  /** Whether the host still lists the card, as a queue decision or as a pending card. */
  const stillAsked = (): Set<string> =>
    new Set([
      ...(decided.value?.rows ?? []).map(PERSONS_ROW_KEY.decisions),
      ...pendingCards.value.map((card) => `${card.sessionId}:${card.asked.id}`),
    ])

  watch([decided, pendingCards], () => {
    const listed = stillAsked()
    for (const key of [...pressed.value.keys()]) {
      if (!listed.has(key)) pressed.value.delete(key)
    }
  })

  function settleFromTheQueue(row: PersonsQueueRow, decision: AttentionDecision): void {
    if (
      !needsYou.value.some((request) => request.key === row.key) &&
      !nobodyHolds.value.has(row.key)
    ) {
      say('Card gone. Open the conversation to answer.')
      return
    }
    answerProviderCard(row, decision, row.liveCard?.ordinal)
  }

  /**
   * A second press while one is sent does nothing. Refusal words stay on the row while it is
   * still listed; otherwise they are said.
   */
  async function answerWhereNobodyHolds(
    row: Pick<PersonsQueueRow, 'key' | 'sessionId' | 'requestId'>,
    send: () => Promise<string | null>,
    cardOrdinal: number | undefined,
  ): Promise<void> {
    const previous = pressed.value.get(row.key)
    if (previous?.sent && previous.cardOrdinal === cardOrdinal) return
    const identity = cardOrdinal === undefined ? {} : { cardOrdinal }
    pressed.value.set(row.key, { ...identity, sent: true, refused: null })
    const said = await send()
    await look()
    if (said === null || pressed.value.get(row.key)?.cardOrdinal !== cardOrdinal) return
    keepOnItsCard(row.key, identity, said)
  }

  function keepOnItsCard(
    key: string,
    identity: Pick<CardPress, 'cardOrdinal'>,
    said: string,
  ): void {
    const stillListed = !lastLookAnswered.value.decisions || stillAsked().has(key)
    if (stillListed) {
      pressed.value.set(key, { ...identity, sent: false, refused: said })
      return
    }
    pressed.value.delete(key)
    say(said)
  }

  /**
   * The conversation's own record shows what became of the press, unless the phone linked again
   * meanwhile: the store that held it is gone, so the card says it instead.
   */
  async function answerOnItsRecord(
    answering: SessionStore,
    row: Pick<PersonsQueueRow, 'key'>,
    send: () => Promise<string | null>,
    cardOrdinal: number | undefined,
  ): Promise<void> {
    pressed.value.delete(row.key)
    const said = await send()
    if (said === null || store() === answering) return
    await look()
    keepOnItsCard(row.key, cardOrdinal === undefined ? {} : { cardOrdinal }, said)
  }

  /**
   * row.sessionId is the asking conversation. Refusal words return to the card only while the
   * question may still be listed; otherwise they are said.
   */
  async function answerFromTheQueue(
    row: PersonsQueueRow,
    response: UserInputResponse,
    onTaken?: () => void,
  ): Promise<string | null> {
    const answering = store()
    if (answering === null) return null
    let taken = false
    const said = await answering.respondUserInput(
      row.sessionId,
      row.requestId,
      response,
      undefined,
      () => {
        taken = true
        onTaken?.()
      },
    )
    await look('action')
    if (said === null) return null
    // Taken but kept for later: its note is said, not returned as a refusal.
    if (taken) {
      say(said)
      return null
    }
    const stillListed =
      !lastLookAnswered.value.questions ||
      (escalated.value?.rows ?? []).some((one) => PERSONS_ROW_KEY.questions(one) === row.key)
    if (stillListed) return said
    say(said)
    return null
  }

  function answerProviderCard(
    row: Pick<PersonsQueueRow, 'key' | 'sessionId' | 'requestId'>,
    decision: AttentionDecision,
    cardOrdinal: number | undefined,
  ): void {
    const answering = store()
    if (answering === null) return
    const { sessionId, requestId } = row
    const answer = answerFor(decision)
    const send = () =>
      'permission' in answer
        ? answering.respondPermission(sessionId, requestId, answer.permission, cardOrdinal)
        : answering.respondUserInput(sessionId, requestId, answer.userInput, cardOrdinal)
    if (answering.get(sessionId)?.control.requestItems.has(requestId))
      void answerOnItsRecord(answering, row, send, cardOrdinal)
    else void answerWhereNobodyHolds(row, send, cardOrdinal)
  }

  function decideFromOverview(request: AttentionRequest, decision: AttentionDecision): void {
    answerProviderCard(request, decision, request.card?.ordinal)
  }

  /** A to-do answer's refusal words, null once its asker has it, or the words of one kept for later. */
  async function answerTodoFromTheQueue(
    send: () => Promise<AnswerAck>,
  ): Promise<string | null | { readonly kept: string }> {
    const ack = await send()
    void look()
    if (ack.outcome === 'refused') return ack.reason
    return ack.reason === undefined ? null : { kept: ack.reason }
  }

  return {
    heldHere,
    queueFacts,
    nobodyHolds,
    settleFromTheQueue,
    answerFromTheQueue,
    decideFromOverview,
    answerTodoFromTheQueue,
  }
}
