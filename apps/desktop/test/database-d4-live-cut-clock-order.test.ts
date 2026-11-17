import { afterEach, describe, expect, it, vi } from 'vitest'
import * as cutBook from '../src/main/turns-the-app-cut-file'
import { createCutsOwner, type CutOwnerStore } from '../src/main/database/sqlite/workspace/cuts-owner'
import type { CutRecord, KeptCuts, StoppedTurnInput } from '../src/main/database/workspace'

const productionNewNoticeId = cutBook.newNoticeId
const prior: CutRecord = {
  turn: 'older-turn', generation: 1, kind: 'quit', cutAt: 10,
  provider: 'claude', profile: 'fern', expected: null, noticeId: 'older-notice',
  aPersonStartedIt: false, state: 'pending', at: 10,
}
const input = (): StoppedTurnInput => ({
  conversation: 'live', turn: 'live-turn', generation: 7, provider: 'claude',
  profile: 'fern', expected: 'known-account', aPersonStartedIt: true,
  aContinuation: false, blocked: false, piecesItNamed: ['work-piece'],
})
afterEach(() => { vi.restoreAllMocks() })
async function fixture() {
  let disk: KeptCuts = { cuts: { older: prior }, lives: {} }
  const trace: string[] = []
  const store: CutOwnerStore = {
    theOpenTurn: () => ({ id: 'quit-turn', generation: 1, blocked: false, openedAt: 1 }),
    howATurnEnded: () => null,
    whatBecameOfAMessage: () => 'absent',
    find: () => null,
    aLifeOpenedTheTurn: () => false,
    theNewestTurn: () => null,
  }
  const service = vi.fn(() => { trace.push('service'); return 'work-piece' })
  const clock = vi.fn(() => { trace.push('clock'); return 123 })
  const save = vi.fn((next: KeptCuts) => { trace.push('save'); disk = next })
  const owner = createCutsOwner(() => disk, save, store, { pieceToContinue: service }, clock)
  await owner.hydrate(100)
  const ids = vi.spyOn(cutBook, 'newNoticeId').mockImplementation(() => {
    trace.push('id')
    return productionNewNoticeId()
  })
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const record = (kind: 'program' | 'limit') => kind === 'program'
    ? owner.recordProgramCut(input()) : owner.recordLimitCut(input(), { resetsAt: 200 })
  return { owner, trace, service, clock, save, ids, warning, record, disk: () => disk }
}

describe('live cuts use the same private clock at their original different cuts', () => {
  it('consumes no clock or ID when the program service judgment fails', async () => {
    const f = await fixture(), before = await f.owner.snapshot()
    f.service.mockImplementation(() => { f.trace.push('service'); throw new Error('service failed') })
    await expect(f.record('program')).rejects.toThrow('service failed')
    expect(f.trace).toEqual(['service'])
    expect(f.clock).not.toHaveBeenCalled()
    expect(f.ids).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
  })

  it('consumes no service judgment or ID when the limit clock fails', async () => {
    const f = await fixture(), before = await f.owner.snapshot()
    f.clock.mockImplementation(() => { f.trace.push('clock'); throw new Error('clock failed') })
    await expect(f.record('limit')).rejects.toThrow('clock failed')
    expect(f.trace).toEqual(['clock'])
    expect(f.service).not.toHaveBeenCalled()
    expect(f.ids).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
  })

  it('consumes one limit clock but no ID when its service judgment fails', async () => {
    const f = await fixture(), before = await f.owner.snapshot()
    f.service.mockImplementation(() => { f.trace.push('service'); throw new Error('service failed') })
    await expect(f.record('limit')).rejects.toThrow('service failed')
    expect(f.trace).toEqual(['clock', 'service'])
    expect(f.clock).toHaveBeenCalledOnce()
    expect(f.ids).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
  })

  it('keeps program service before a failing clock, without allocating an ID or saving', async () => {
    const f = await fixture(), before = await f.owner.snapshot()
    f.clock.mockImplementation(() => { f.trace.push('clock'); throw new Error('clock failed') })
    await expect(f.record('program')).rejects.toThrow('clock failed')
    expect(f.trace).toEqual(['service', 'clock'])
    expect(f.ids).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
  })

  it.each(['program', 'limit'] as const)('keeps old state and saves nothing on a %s ID failure', async (kind) => {
    const f = await fixture(), before = await f.owner.snapshot()
    f.ids.mockImplementation(() => { f.trace.push('id'); throw new Error('ID failed') })
    await expect(f.record(kind)).rejects.toThrow('ID failed')
    expect(f.trace).toEqual(kind === 'program' ? ['service', 'clock', 'id'] : ['clock', 'service', 'id'])
    expect(f.clock).toHaveBeenCalledOnce()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
  })

  it.each(['program', 'limit'] as const)('saves the one exact %s time and returns the actual saved ID', async (kind) => {
    const f = await fixture()
    const accepted = await f.record(kind)
    expect(f.trace).toEqual(kind === 'program'
      ? ['service', 'clock', 'id', 'save'] : ['clock', 'service', 'id', 'save'])
    expect(f.clock).toHaveBeenCalledOnce()
    expect(f.ids).toHaveBeenCalledOnce()
    expect(f.save).toHaveBeenCalledOnce()
    expect(accepted).toMatchObject({
      record: { kind, cutAt: 123, at: 123, inARow: 0, state: 'pending' }, piece: 'work-piece',
    })
    expect(accepted?.record).toEqual(f.disk().cuts['live'])
    expect(accepted?.record.noticeId).toBe(f.ids.mock.results[0]?.value)
    expect(accepted?.record.noticeId).toMatch(/^msg_[0-9a-f-]{36}$/)
    expect(f.disk().cuts['older']).toEqual(prior)
  })

  it.each(['program', 'limit'] as const)('preserves the %s failed-save warning/null result and old state', async (kind) => {
    const f = await fixture(), before = await f.owner.snapshot()
    f.save.mockImplementation(() => { f.trace.push('save'); throw new Error('save failed') })
    await expect(f.record(kind)).resolves.toBeNull()
    expect(f.save).toHaveBeenCalledOnce()
    expect(f.warning).toHaveBeenCalledWith('runtime host could not keep the turns it cut: save failed')
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
  })

  it('uses the same sampled limit time for reset distance and the saved stamps', async () => {
    const f = await fixture()
    const accepted = await f.owner.recordLimitCut(input(), { resetsAt: 123 + 24 * 60 * 60_000 + 1 })
    expect(f.clock).toHaveBeenCalledOnce()
    expect(accepted?.record).toMatchObject({
      cutAt: 123, at: 123, state: { ended: 'reset-too-far' },
    })
  })

  it('keeps the quit explicit clock/eligible ID contract without sampling the bound live-cut clock', async () => {
    const f = await fixture()
    f.clock.mockImplementation(() => { throw new Error('quit must not sample the live clock') })
    expect(await f.owner.recordQuit([{
      conversation: 'quit', provider: 'claude', profile: 'fern', expected: null,
      aPersonStartedIt: true, at: 456,
    }])).toBe(true)
    expect(f.clock).not.toHaveBeenCalled()
    expect(f.service).not.toHaveBeenCalled()
    expect(f.ids).toHaveBeenCalledOnce()
    expect(f.disk().cuts['quit']).toMatchObject({ kind: 'quit', cutAt: 456, at: 456 })
  })
})
