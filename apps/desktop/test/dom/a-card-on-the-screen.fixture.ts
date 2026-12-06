import { vi } from 'vitest'
import { LOOK_EVERY_MS } from '../../src/renderer/src/lib/persons-queue'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'

// What the tests of the cards a person answers on the whole screen share.
export { askedOfAPerson, routedProviderQuestion }
export { mount } from './harness'
export { standInForMainsCount } from './mains-waiting-count'
export {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
  walk,
} from './runtime-screen-fixture'

/**
 * Makes `change`, which tells the window the list moved, and lets the window's read spacing (a read
 * waits {@link LOOK_EVERY_MS} after the last one started) pass at once rather than waiting it out.
 */
export async function changedAfterTheReadSpacing(change: () => void): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    change()
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS)
  } finally {
    vi.useRealTimers()
  }
}

/** A question Ada asked the person, to be answered in their own words. */
export function aQuestionInWords(askedBy: string, words: string, at?: number) {
  return routedProviderQuestion(
    askedOfAPerson({ requestId: 'req_fictional', askedBy, ...(at === undefined ? {} : { at }) }),
    () => 'Ada',
    undefined,
    {
      raisedBy: 'this-app',
      asked: {
        prompt: words,
        context: null,
        passedUp: false,
        parts: [{ id: 'answer', prompt: words, options: [] }],
      },
    },
  )
}
