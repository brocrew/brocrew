import { describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import { useQueueAnswers } from '../src/renderer/src/composables/useQueueAnswers'
import type { CardPress } from '../src/renderer/src/lib/attention'
import type { PersonsQueueRow } from '../src/renderer/src/lib/persons-queue'
import type { SessionStore } from '../src/renderer/src/lib/session-store'
import type { PendingCard, ProviderRequestEvent } from '../src/shared/question-contracts'
import { PENDING } from './helpers/queue-fixtures'

/**
 * A press from Waiting on you, on a card no window here holds, is refused because the provider
 * restarted and asked again under the same id. The refusal is about the card pressed on, so it is
 * said once; the card now listed under that id keeps its buttons and shows no refusal.
 */

const NO_LONGER_WAITING = 'the agent is no longer waiting for an answer to this'
const SESSION = 'sess_away'
const ID = 'number:901'
const KEY = `${SESSION}:${ID}`

describe('a refusal from the queue', () => {
  const aQueue = (askAgain: boolean) => {
    const card: PendingCard = {
      sessionId: SESSION,
      asked: { ...PENDING[1]!.event, id: ID } as ProviderRequestEvent,
      at: 1_000,
      ordinal: 1,
      provider: 'codex',
      profileId: 'worker',
      cwd: '/work',
      hasACommander: false,
      routed: true,
    }
    const pendingCards = ref<PendingCard[]>([card])
    const presses: number[] = []
    const said: string[] = []
    const store = {
      live: ref([]),
      get: () => undefined,
      respondPermission: async (
        _sessionId: string,
        _requestId: string,
        _decision: unknown,
        ordinal: number,
      ) => {
        presses.push(ordinal)
        if (askAgain) pendingCards.value = [{ ...card, ordinal: 2 }]
        return NO_LONGER_WAITING
      },
    }
    const answers = useQueueAnswers({
      store: () => store as unknown as SessionStore,
      needsYou: ref([]),
      pendingCards,
      decided: ref(null),
      escalated: ref(null),
      pressed: ref(new Map<string, CardPress>()),
      lastLookAnswered: ref({ questions: true, decisions: true }),
      nameOf: (slug) => slug,
      look: async () => {},
      say: (words) => void said.push(words),
    })
    const replace = () => {
      pendingCards.value = [{ ...card, ordinal: 2 }]
    }
    return { answers, presses, replace, said }
  }

  const pressAllow = async (answers: ReturnType<typeof aQueue>['answers']) => {
    const row = answers.nobodyHolds.value.get(KEY)!
    const allow = row.decisions.find(
      (one) => one.kind === 'permission' && one.decision.outcome === 'allow',
    )!
    answers.decideFromOverview(row, allow)
    for (let tick = 0; tick < 5; tick++) await nextTick()
    return answers.nobodyHolds.value.get(KEY)!
  }

  it('is said once when the card listed now was asked again, which keeps its buttons', async () => {
    const { answers, presses, said } = aQueue(true)
    const after = await pressAllow(answers)
    expect(presses).toEqual([1])
    expect(after.card?.ordinal).toBe(2)
    expect(after.refused).toBeNull()
    expect(after.sent).toBe(false)
    expect(after.decisions.length).toBeGreaterThan(0)
    expect(said).toEqual([NO_LONGER_WAITING])
  })

  it('sends the pressed queue row after the list has a new card with the same key', () => {
    const { answers, presses, replace } = aQueue(false)
    const shown = answers.nobodyHolds.value.get(KEY)!
    const row = { key: KEY, sessionId: SESSION, requestId: ID, liveCard: shown.card }
    const allow = shown.decisions.find(
      (one) => one.kind === 'permission' && one.decision.outcome === 'allow',
    )!
    replace()
    expect(answers.nobodyHolds.value.get(KEY)?.card?.ordinal).toBe(2)
    answers.settleFromTheQueue(row as PersonsQueueRow, allow)
    expect(presses).toEqual([1])
  })

  it('stays on the card pressed while that card is still listed', async () => {
    const { answers, presses, said } = aQueue(false)
    const after = await pressAllow(answers)
    expect(presses).toEqual([1])
    expect(after.card?.ordinal).toBe(1)
    expect(after.refused).toBe(NO_LONGER_WAITING)
    expect(said).toEqual([])
  })
})
