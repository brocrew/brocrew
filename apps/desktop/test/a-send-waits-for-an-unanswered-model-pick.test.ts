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
      answers.push({ resolve: () => resolve({ thePick: null } as never), reject })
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

  it('draws the newer pick when the older answer comes after it', async () => {
    const settings = (model: string) => ({ settings: { model }, thePick: null }) as never
    const answers: ((model: string) => void)[] = []
    const own = fakeBridge()
    own.setSessionSetting = () =>
      new Promise((resolve) => void answers.push((model) => resolve(settings(model))))
    const other = createSessionStore(own)
    const otherId = (await other.create({ provider: 'codex' })) ?? ''
    const shown = other.get(otherId)!
    shown.meta = { ...shown.meta!, settings: { model: 'fictional-first' } } as never
    const older = other.setSessionSetting(otherId, { kind: 'model', value: 'fictional-a' })
    const newer = other.setSessionSetting(otherId, { kind: 'model', value: 'fictional-b' })
    // The host answers the newer first; the overtaken one then answers with what stands.
    answers[1]!('fictional-b')
    await newer
    expect(shown.switching).toBe(1)
    answers[0]!('fictional-b')
    await older
    expect(shown.switching).toBe(0)
    expect(shown.meta?.settings.model).toBe('fictional-b')
  })

  it('does not hold sends for plan mode', async () => {
    const { store, id, record } = await aConversation()
    void store.setSessionSetting(id, { kind: 'planMode', on: true })
    expect(record.switching ?? 0).toBe(0)
  })
})
