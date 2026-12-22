import { expect, it, vi } from 'vitest'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import { windowFoldCache } from '../src/main/db/window-fold-cache'
import { aFilesWorkspace, aGivenTaskTold, giveAnother } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * A holder's kept reconciliation fold is carried forward as its turns start and end, so a big busy
 * conversation is not folded whole at every turn, and it answers as a whole fold at every step.
 */

type Incidents = Extract<WindowReadResult, { kind: 'incidents' }>

it('a reconciliation fold carried across turn starts and ends answers as a whole fold', () => {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const holder = given.holder
  const append = (event: Record<string, unknown>) =>
    f.store.append(holder, f.store.nextOrdinal(holder), event as never, 4)
  const { engine } = aFoldCountingEngine(f.file)
  const noted = vi.fn<(kind: string, sessionId: string, ms: number) => void>()
  Object.assign(engine, { answers: windowFoldCache(undefined, noted) })
  const incidents = (read: () => WindowReadResult): Incidents => {
    const result = read()
    if (result.kind !== 'incidents') throw new Error('not an incidents reading')
    return result
  }
  const token = incidents(() => engine.read({ kind: 'incidents' })).routing.cacheToken!
  expect(noted.mock.calls.map(([kind]) => kind)).toContain('reconciliation')

  const steps: (() => void)[] = [
    () => append({ type: 'user_turn', text: 'Fictional work underway', drives: given.id }),
    () => append({ type: 'status', state: 'working' }),
    () => append({ type: 'turn', state: 'completed' }),
    () => append({ type: 'status', state: 'idle' }),
    () => append({ type: 'user_turn', text: 'Fictional next step' }),
    () => giveAnother(f, given.giver, holder, given.parent, 'w_fictional_child'),
    () => append({ type: 'turn', state: 'completed' }),
    () => append({ type: 'user_turn', text: 'Fictional third step', drives: given.id }),
    // A turn that ends by its status rather than a turn row.
    () => append({ type: 'status', state: 'idle' }),
    () => append({ type: 'user_turn', text: 'Fictional fourth step' }),
    () => append({ type: 'status', state: 'working' }),
  ]
  for (const [step, write] of steps.entries()) {
    write()
    noted.mockClear()
    const carried = incidents(() =>
      engine.read({ kind: 'incidents', reuse: { token, changed: [], touched: [holder] } }),
    )
    const whole = noted.mock.calls.filter(([kind]) => kind === 'reconciliation')
    const cold = incidents(() => aFoldCountingEngine(f.file).engine.read({ kind: 'incidents' }))
    expect({ step, owners: carried.owners }).toEqual({ step, owners: cold.owners })
    expect({ step, whole }).toEqual({ step, whole: [] })
  }
})

it('a torn row after the kept rows is not carried over: it is folded whole, as cold', () => {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const holder = given.holder
  f.store.append(
    holder,
    f.store.nextOrdinal(holder),
    { type: 'user_turn', text: 'Fictional work underway', drives: given.id } as never,
    4,
  )
  const { engine } = aFoldCountingEngine(f.file)
  const noted = vi.fn<(kind: string, sessionId: string, ms: number) => void>()
  Object.assign(engine, { answers: windowFoldCache(undefined, noted) })
  const first = engine.read({ kind: 'incidents' })
  if (first.kind !== 'incidents') throw new Error('not an incidents reading')
  f.db
    .prepare(
      `INSERT INTO events(id, session_id, ordinal, type, payload, created_at, generation)
       VALUES (?, ?, ?, 'work_status_set', '{', 4, 0)`,
    )
    .run(`torn-${f.store.nextOrdinal(holder)}`, holder, f.store.nextOrdinal(holder))
  const ended = { type: 'turn', state: 'completed' }
  f.store.append(holder, f.store.nextOrdinal(holder), ended as never, 4)
  noted.mockClear()
  const reuse = { token: first.routing.cacheToken!, changed: [], touched: [holder] }
  const carried = engine.read({ kind: 'incidents', reuse })
  const cold = aFoldCountingEngine(f.file).engine.read({ kind: 'incidents' })
  if (carried.kind !== 'incidents' || cold.kind !== 'incidents') throw new Error('not incidents')
  expect(noted.mock.calls.map(([kind]) => kind)).toContain('reconciliation')
  expect(carried.owners).toEqual(cold.owners)
})
