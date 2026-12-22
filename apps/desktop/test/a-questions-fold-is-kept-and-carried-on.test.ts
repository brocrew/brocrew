import { expect, it, vi } from 'vitest'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import { createSessionStore } from '../src/main/db/session-store'
import { windowFoldCache } from '../src/main/db/window-fold-cache'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * A conversation's raised questions are kept and carried forward as new question rows land, so a
 * read that looks up each open question's asker does not fold that asker's questions whole again
 * for every question, and the answer is a whole fold's at every step.
 */

const asked = (requestId: string, prompt = 'Which fictional tone?') => ({
  type: 'question_asked',
  requestId,
  prompt,
  questions: [{ id: 'answer', prompt, options: [] }],
})

function anAsker() {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const asker = given.holder
  const append = (event: Record<string, unknown>) =>
    f.store.append(asker, f.store.nextOrdinal(asker), event as never, 4)
  const askThePerson = (requestId: string) => {
    append(asked(requestId))
    append({ type: 'request_routed', requestId, to: 'a-person', parent: null })
  }
  return { f, asker, append, askThePerson }
}

const entries = (raised: ReadonlyMap<string, unknown>) => [...raised]

it('a questions fold carried on row by row answers as a whole fold, at every step', () => {
  const { f, asker, append, askThePerson } = anAsker()
  const steps: (() => void)[] = [
    () => askThePerson('q1'),
    () => askThePerson('q2'),
    // The same question asked again: its newest row is the question.
    () => append(asked('q1', 'Which fictional colour?')),
    () => append({ type: 'status', state: 'working' }),
    () =>
      append({
        type: 'user_input_request',
        id: 'u1',
        prompt: 'Allow the fictional step?',
        questions: [{ id: 'answer', prompt: 'Allow the fictional step?', options: [] }],
      }),
    () => askThePerson('q3'),
  ]
  for (const [step, write] of steps.entries()) {
    write()
    const carried = entries(f.store.questionsRaisedIn(asker))
    const whole = entries(createSessionStore(f.db).questionsRaisedIn(asker))
    expect({ step, carried }).toEqual({ step, carried: whole })
  }
  expect(f.store.questionsRaisedIn(asker).get('q1')?.prompt).toBe('Which fictional colour?')
})

it('a window read folds an asker’s questions once, not once per open question, and carries them', () => {
  const { f, asker, askThePerson } = anAsker()
  for (let n = 0; n < 12; n++) askThePerson(`q${n}`)
  const { engine } = aFoldCountingEngine(f.file)
  const noted = vi.fn<(kind: string, sessionId: string, ms: number) => void>()
  Object.assign(engine, { answers: windowFoldCache(undefined, noted) })
  const incidents = (read: () => WindowReadResult) => {
    const result = read()
    if (result.kind !== 'incidents') throw new Error('not an incidents reading')
    return result
  }
  const questionFolds = () => noted.mock.calls.filter(([kind]) => kind === 'questions')
  const token = incidents(() => engine.read({ kind: 'incidents' })).routing.cacheToken!
  expect(questionFolds()).toHaveLength(1)

  const warm = () => {
    noted.mockClear()
    return incidents(() =>
      engine.read({ kind: 'incidents', reuse: { token, changed: [], touched: [asker] } }),
    )
  }
  warm()
  expect(questionFolds()).toEqual([])

  askThePerson('q-new')
  const carried = warm()
  expect(questionFolds()).toEqual([])
  const cold = incidents(() => aFoldCountingEngine(f.file).engine.read({ kind: 'incidents' }))
  expect(carried.reads).toEqual(cold.reads)
  expect(carried.owners).toEqual(cold.owners)
})
