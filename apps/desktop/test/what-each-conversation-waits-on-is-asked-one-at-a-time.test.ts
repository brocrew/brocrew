import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { oneReadAtATime } from '../src/renderer/src/lib/one-read-at-a-time'
import { deferred } from './helpers/test-timing'
import { readScreenModules } from './lib/runtime-screen-source'

/**
 * What each conversation is waiting on is asked for by the five-second tick, by a return to the
 * window and by the start, whether or not an earlier ask is still unanswered, and in a busy hour an
 * answer takes seconds: ten asks in one moment were ten reads queued on one reader. It is held to
 * one in flight and one owed, as the look at what a person must answer is. What began to wait while
 * a read ran is in the next answer, which starts as that read ends, and an older answer never lands
 * over a newer. These run the screen's own code for it against held replies.
 */
const ATTENTION = readScreenModules('useRuntimeAttention')
const SCREEN = readScreenModules('useRuntimeScreenReadings')

type Waiting = { note: string } | null

/** From the read's declaration to the line that holds it to one round, or to its end without one. */
function theRead(): string {
  const start = ATTENTION.indexOf('async function readWhatIsWaiting')
  if (start < 0) throw new Error('the screen lost its read of what each one waits on')
  const marker = 'const readWhatIsWaiting = oneReadAtATime(readWhatIsWaitingOnce)'
  const held = ATTENTION.indexOf(marker, start)
  const end = held >= 0 ? held + marker.length : ATTENTION.indexOf('\n}\n', start) + 2
  return ATTENTION.slice(start, end)
}

function aScreen() {
  const answers: Array<ReturnType<typeof deferred<Waiting>>> = []
  const store = {
    whatEachConversationIsWaitingOn: vi.fn(() => {
      const answer = deferred<Waiting>()
      answers.push(answer)
      return answer.promise
    }),
  }
  const conversationWaits: { value: Waiting } = { value: null }
  const js = ts.transpileModule(theRead(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText
  const readWhatIsWaiting = runInNewContext(`${js}\n;readWhatIsWaiting`, {
    store,
    conversationWaits,
    oneReadAtATime,
  }) as () => Promise<void>
  return { store, answers, readWhatIsWaiting, held: () => conversationWaits.value?.note }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('what each conversation waits on is asked one at a time', () => {
  it('is still asked by the tick, by a return to the window and by the start', () => {
    expect(SCREEN.match(/void readWhatIsWaiting\(\)/g)).toHaveLength(3)
  })

  it('ten asks in one moment make two reads, not ten', async () => {
    const { store, answers, readWhatIsWaiting } = aScreen()
    for (let ask = 0; ask < 10; ask++) void readWhatIsWaiting()
    expect(store.whatEachConversationIsWaitingOn).toHaveBeenCalledTimes(1)
    answers[0]!.resolve({ note: 'first' })
    await flush()
    expect(store.whatEachConversationIsWaitingOn).toHaveBeenCalledTimes(2)
    answers[1]!.resolve({ note: 'second' })
    await flush()
    expect(store.whatEachConversationIsWaitingOn).toHaveBeenCalledTimes(2)
  })

  it('what began to wait while a read ran is in the answer that starts as it ends', async () => {
    const { store, answers, readWhatIsWaiting, held } = aScreen()
    void readWhatIsWaiting()
    // A question arrives while the first read runs, and the tick asks again.
    void readWhatIsWaiting()
    answers[0]!.resolve({ note: 'before the question' })
    await flush()
    // The next read began at once, with no wait of five seconds, and it is the one that holds the question.
    expect(store.whatEachConversationIsWaitingOn).toHaveBeenCalledTimes(2)
    expect(held()).toBe('before the question')
    answers[1]!.resolve({ note: 'with the question' })
    await flush()
    expect(held()).toBe('with the question')
  })

  it('a window that was hidden and comes back, asking beside the tick, reads twice at most and shows the newest', async () => {
    const { store, answers, readWhatIsWaiting, held } = aScreen()
    void readWhatIsWaiting()
    answers[0]!.resolve({ note: 'when it was hidden' })
    await flush()
    // It comes back: the return, the tick and the start's own look land together.
    void readWhatIsWaiting()
    void readWhatIsWaiting()
    void readWhatIsWaiting()
    expect(store.whatEachConversationIsWaitingOn).toHaveBeenCalledTimes(2)
    answers[1]!.resolve({ note: 'on its return' })
    await flush()
    expect(store.whatEachConversationIsWaitingOn).toHaveBeenCalledTimes(3)
    answers[2]!.resolve({ note: 'the newest' })
    await flush()
    expect(held()).toBe('the newest')
  })

  it('a refused read keeps what was last read, and the one after it still reads', async () => {
    const { store, answers, readWhatIsWaiting, held } = aScreen()
    void readWhatIsWaiting()
    answers[0]!.resolve({ note: 'kept' })
    await flush()
    void readWhatIsWaiting()
    answers[1]!.resolve(null)
    await flush()
    expect(held()).toBe('kept')
    void readWhatIsWaiting()
    expect(store.whatEachConversationIsWaitingOn).toHaveBeenCalledTimes(3)
  })

  it('an older answer never lands over a newer one', async () => {
    const { answers, readWhatIsWaiting, held } = aScreen()
    void readWhatIsWaiting()
    void readWhatIsWaiting()
    // Whichever read began last answers first, and the one before it answers late.
    answers.at(-1)!.resolve({ note: 'newer' })
    await flush()
    for (const late of answers.slice(0, -1)) late.resolve({ note: 'older' })
    await flush()
    expect(held()).not.toBe('older')
  })
})
