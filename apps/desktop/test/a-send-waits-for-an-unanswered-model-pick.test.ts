import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { fakeBridge } from './lib/session-store-double'

/** The window holds a conversation's sends while its model or effort pick is unanswered. */

afterEach(() => vi.useRealTimers())

const PICK = { kind: 'model', value: 'fictional-next-model' } as const

async function aConversation() {
  const bridge = fakeBridge()
  const answers: { resolve: () => void; reject: (cause: Error) => void }[] = []
  bridge.setSessionSetting = () =>
    new Promise((resolve, reject) => {
      answers.push({ resolve: () => resolve({ settings: {}, thePick: null } as never), reject })
    })
  const store = createSessionStore(bridge)
  const id = (await store.create({ provider: 'codex' })) ?? ''
  return { store, id, answers, record: store.get(id)! }
}

describe('a model pick that is on its way', () => {
  it('holds sends until every pick is answered', async () => {
    const { store, id, answers, record } = await aConversation()
    const first = store.setSessionSetting(id, PICK)
    const second = store.setSessionSetting(id, PICK)
    expect(record.switching).toBe(2)
    answers[0]!.resolve()
    await first
    expect(record.switching).toBe(1)
    answers[1]!.resolve()
    await second
    expect(record.switching).toBe(0)
  })

  it('lets go on a refusal, says why, and holds again on the next try', async () => {
    const { store, id, answers, record } = await aConversation()
    const refused = store.setSessionSetting(id, PICK)
    answers[0]!.reject(new Error('That model is not available.'))
    await refused
    expect(record.switching).toBe(0)
    expect(record.error).toContain('That model is not available.')
    const again = store.setSessionSetting(id, PICK)
    expect(record.switching).toBe(1)
    answers[1]!.resolve()
    await again
    expect(record.switching).toBe(0)
  })

  it('keeps holding past a command’s bound, says so, and lets go on the late answer', async () => {
    const { store, id, answers, record } = await aConversation()
    vi.useFakeTimers()
    const pick = store.setSessionSetting(id, PICK)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(record.switching).toBe(1)
    expect(record.unanswered).toBe(1)
    answers[0]!.resolve()
    await pick
    expect(record.switching).toBe(0)
    expect(record.unanswered).toBe(0)
  })

  it('lets go at once on a refusal thrown back to the picker', async () => {
    const { store, id, answers, record } = await aConversation()
    const pick = store.setSessionSetting(id, PICK, 'throw')
    answers[0]!.reject(new Error('That model is not available.'))
    await expect(pick).rejects.toThrow('That model is not available.')
    expect(record.switching).toBe(0)
  })

  /** Two different picks, the newer answered first; the older then answers with what stands. */
  async function twoPicks(newer: 'taken' | 'refused') {
    const bridge = fakeBridge()
    const answers: { stands: (model: string) => void; refuse: () => void }[] = []
    bridge.setSessionSetting = () =>
      new Promise((resolve, reject) => {
        answers.push({
          stands: (model) => resolve({ settings: { model }, thePick: null } as never),
          refuse: () => reject(new Error('That model is not available.')),
        })
      })
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'codex' })) ?? ''
    const record = store.get(id)!
    const older = store.setSessionSetting(id, { kind: 'model', value: 'fictional-a' })
    const later = store.setSessionSetting(id, { kind: 'model', value: 'fictional-b' })
    const stands = newer === 'taken' ? 'fictional-b' : 'fictional-first'
    if (newer === 'taken') answers[1]!.stands(stands)
    else answers[1]!.refuse()
    await later
    expect(record.switching).toBe(1)
    answers[0]!.stands(stands)
    await older
    expect(record.switching).toBe(0)
    await store.send(id, 'A fictional next message.')
    return { record, bridge }
  }

  it('draws the newer pick when the older answer comes after it, and sends once', async () => {
    const { record, bridge } = await twoPicks('taken')
    expect(record.meta?.settings.model).toBe('fictional-b')
    expect(bridge.__inputs).toHaveLength(1)
  })

  it('keeps what stood when the newer pick is refused, and sends once', async () => {
    const { record, bridge } = await twoPicks('refused')
    expect(record.meta?.settings.model).toBe('fictional-first')
    expect(bridge.__inputs).toHaveLength(1)
  })

  it('keeps a recorded row left and returned to past a command’s bound, still holding', async () => {
    const bridge = fakeBridge()
    let answer = (): void => {}
    bridge.setSessionSetting = () =>
      new Promise((resolve) => {
        answer = () => resolve({ settings: { model: 'fictional-next' }, thePick: null } as never)
      })
    const store = createSessionStore(bridge)
    const id = 'sess_recorded'
    const ended = { type: 'status', state: 'ended' } as never
    bridge.__history.set(id, [{ ordinal: 0, at: 1_700_000_000_000, event: ended }])
    await store.look(id)
    const record = store.get(id)
    vi.useFakeTimers()
    const pick = store.setSessionSetting(id, PICK)
    await vi.advanceTimersByTimeAsync(20_000)
    store.forget(id)
    expect(store.get(id)).toBe(record)
    await store.look(id)
    expect(store.get(id)).toBe(record)
    expect(store.get(id)?.switching).toBe(1)
    answer()
    await pick
    expect(store.get(id)?.switching).toBe(0)
    expect(store.get(id)?.meta?.settings.model).toBe('fictional-next')
  })

  it('lets go of a row left meanwhile once its pick is answered', async () => {
    const bridge = fakeBridge()
    let answer = (): void => {}
    bridge.setSessionSetting = () =>
      new Promise((resolve) => {
        answer = () => resolve({ settings: {}, thePick: null } as never)
      })
    const store = createSessionStore(bridge)
    const id = 'sess_left'
    const ended = { type: 'status', state: 'ended' } as never
    bridge.__history.set(id, [{ ordinal: 0, at: 1_700_000_000_000, event: ended }])
    await store.look(id)
    vi.useFakeTimers()
    const pick = store.setSessionSetting(id, PICK)
    await vi.advanceTimersByTimeAsync(20_000)
    store.forget(id)
    expect(store.get(id)).not.toBeNull()
    answer()
    await pick
    expect(store.get(id)).toBeNull()
  })

  it('does not hold sends for plan mode', async () => {
    const { store, id, record } = await aConversation()
    void store.setSessionSetting(id, { kind: 'planMode', on: true })
    expect(record.switching ?? 0).toBe(0)
  })
})
