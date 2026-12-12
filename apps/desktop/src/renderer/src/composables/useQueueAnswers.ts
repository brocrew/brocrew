import { computed, watch, type Ref } from 'vue'
import type {
  LedgerWalk,
  PendingCard,
  PersonsDecision,
  PersonsQuestion,
} from '../../../shared/question-contracts'
import type { UserInputResponse } from '../../../shared/runtime-ipc'
import {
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

  /** The cards the host still lists, as queue decisions or pending cards, with when each was raised. */
  const stillAsked = (): Map<string, number | undefined> =>
    new Map([
      ...(decided.value?.rows ?? []).map(
        (one) => [`${one.request.askedBy}:${one.request.requestId}`, one.card?.at] as const,
      ),
      ...pendingCards.value.map((card) => [`${card.sessionId}:${card.asked.id}`, card.at] as const),
    ])

  watch([decided, pendingCards], () => {
    const listed = stillAsked()
    for (const key of [...pressed.value.keys()]) {
      if (!listed.has(key)) pressed.value.delete(key)
    }
  })

  /** Re-finds the live card at press time, because queue rows can lag store.live. */
  function settleFromTheQueue(row: PersonsQueueRow, decision: AttentionDecision): void {
    const live = needsYou.value.find((request) => request.key === row.key)
    const unheld = nobodyHolds.value.get(row.key)
    if (live === undefined && unheld !== undefined) {
      void answerWhereNobodyHolds(unheld, decision)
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
    row: Pick<AttentionRequest, 'key' | 'sessionId' | 'requestId' | 'at'>,
    decision: AttentionDecision,
  ): Promise<void> {
    const answering = store()
    const at = row.at
    if (answering === null || at === null || pressed.value.get(row.key)?.sent === true) return
    pressed.value.set(row.key, { sent: true, refused: null })
    const answer = answerFor(decision)
    const said =
      'permission' in answer
        ? await answering.respondPermission(row.sessionId, row.requestId, at, answer.permission)
        : await answering.respondUserInput(row.sessionId, row.requestId, at, answer.userInput)
    await look()
    if (said === null) return
    // A card raised since under the same id is another card: the words are said, not pinned on it.
    const listed = stillAsked()
    const stillListed =
      !lastLookAnswered.value.decisions ||
      (listed.has(row.key) && (listed.get(row.key) ?? at) === at)
    if (stillListed) {
      pressed.value.set(row.key, { sent: false, refused: said })
      return
    }
    pressed.value.delete(row.key)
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
    const answering = store()
    const at = row.liveCard?.at ?? row.blockedSince
    if (answering === null || at === undefined || at === null) return null
    let taken = false
    const said = await answering.respondUserInput(
      row.sessionId,
      row.requestId,
      at,
      response,
      () => {
        taken = true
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
      (escalated.value?.rows ?? []).some(
        (one) => `${one.request.askedBy}:${one.request.requestId}` === row.key,
      )
    if (stillListed) return said
    say(said)
    return null
  }

  /** False for a card drawn from the host's list: this screen's transcript does not have it. */
  const holdsTheCard = (request: AttentionRequest): boolean =>
    store()?.get(request.sessionId)?.control.requestItems.has(request.requestId) === true

  /** The host checks control on the way in. */
  function decideFromOverview(request: AttentionRequest, decision: AttentionDecision): void {
    const answering = store()
    if (answering === null || !holdsTheCard(request)) {
      void answerWhereNobodyHolds(request, decision)
      return
    }
    const at = request.at
    if (at === null) return
    // request.sessionId, not the active conversation: the card may be in another one.
    const answer = answerFor(decision)
    if ('permission' in answer) {
      void answering.respondPermission(request.sessionId, request.requestId, at, answer.permission)
      return
    }
    void answering.respondUserInput(request.sessionId, request.requestId, at, answer.userInput)
  }

  return {
    heldHere,
    nobodyHolds,
    holdsTheCard,
    settleFromTheQueue,
    answerFromTheQueue,
    decideFromOverview,
  }
}
