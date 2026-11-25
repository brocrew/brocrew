import { newAskedQuestionId } from '../../src/main/db/ids'
import type { SessionStore } from '../../src/main/db/session-store'
import type { ActedBy } from '../../src/shared/who-did-it'

interface ForwardedQuestion {
  readonly asker: string
  readonly original: string
  readonly forwarder: string
  readonly to: 'the-parent' | 'a-person'
  readonly parent?: string
  readonly context?: string
  /** How the copy was decided before forwarding was retired; left out, it was never decided. */
  readonly decided?: { readonly outcome: 'answered' | 'rejected'; readonly by: ActedBy }
}

/**
 * Seed the ledger rows left by a historical forward: the copy, its routing, and its decision if it
 * was decided. Nothing passes questions up any more, so a copy never decided reads
 * `forwarding-retired`.
 */
export function recordForwardedQuestion(
  store: SessionStore,
  now: () => number,
  { asker, original, forwarder, to, parent, context, decided }: ForwardedQuestion,
): string {
  const carried = store.questionsRaisedIn(asker).get(original)
  if (carried === undefined) throw new Error(`Original question ${original} is missing`)
  const copy = newAskedQuestionId()
  store.atomically(() => {
    store.append(
      forwarder,
      store.nextOrdinal(forwarder),
      {
        type: 'question_asked',
        requestId: copy,
        passedUpFrom: original,
        prompt: carried.prompt,
        questions: carried.questions,
        ...(context === undefined ? {} : { context }),
      },
      now(),
    )
    store.append(
      forwarder,
      store.nextOrdinal(forwarder),
      { type: 'request_routed', requestId: copy, to, ...(parent === undefined ? {} : { parent }) },
      now(),
    )
    if (decided !== undefined) {
      store.append(
        forwarder,
        store.nextOrdinal(forwarder),
        { type: 'user_decision', requestId: copy, outcome: decided.outcome, by: decided.by },
        now(),
      )
    }
  })
  return copy
}
