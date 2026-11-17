import { afterEach, describe, expect, it, vi } from 'vitest'
import * as cutBook from '../src/main/turns-the-app-cut-file'
import { createCutsOwner, type CutOwnerStore } from '../src/main/database/sqlite/workspace/cuts-owner'
import type { CutRecord, KeptCuts, QuitSessionInput } from '../src/main/database/workspace'

const productionNewNoticeId = cutBook.newNoticeId
const prior: CutRecord = {
  turn: 'older-turn', generation: 1, kind: 'quit', cutAt: 10,
  provider: 'claude', profile: 'fern', expected: null, noticeId: 'older-notice',
  aPersonStartedIt: false, state: 'pending', at: 10,
}
const input = (conversation: string): QuitSessionInput => ({
  conversation, provider: 'claude', profile: 'fern', expected: 'known-account',
  aPersonStartedIt: true, at: 456,
})
const openTurn = (conversation: string): ReturnType<CutOwnerStore['theOpenTurn']> =>
  conversation === 'null' ? null : {
    id: 'turn-' + conversation, generation: 7,
    blocked: conversation === 'blocked', openedAt: 123,
  }
afterEach(() => { vi.restoreAllMocks() })
async function fixture() {
  const trace: string[] = []
  let disk: KeptCuts = { cuts: { older: prior }, lives: {} }
  const open = vi.fn((conversation: string) => {
    trace.push('open:' + conversation)
    return openTurn(conversation)
  })
  const ended = vi.fn((conversation: string): ReturnType<CutOwnerStore['howATurnEnded']> => {
    trace.push('ended:' + conversation)
    return null
  })
  const store: CutOwnerStore = {
    theOpenTurn: open,
    howATurnEnded: ended,
    whatBecameOfAMessage: () => 'absent',
    find: () => null,
    aLifeOpenedTheTurn: () => false,
    theNewestTurn: () => null,
  }
  const save = vi.fn((kept: KeptCuts) => { trace.push('save'); disk = kept })
  const owner = createCutsOwner(() => disk, save, store, { pieceToContinue: () => null }, () => {
    throw new Error('quit must not sample the live-cut clock')
  })
  await owner.hydrate(100)
  const ids = vi.spyOn(cutBook, 'newNoticeId').mockImplementation(() => {
    trace.push('id')
    return productionNewNoticeId()
  })
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  return { owner, trace, open, ended, save, ids, warning, disk: () => disk }
}

describe('quit notice IDs are generated at their eligible native cut', () => {
  it('allocates no ID and saves nothing for empty, null or blocked inputs', async () => {
    const f = await fixture()
    const before = await f.owner.snapshot()
    expect(await f.owner.recordQuit([])).toBe(true)
    expect(await f.owner.recordQuit([input('null'), input('blocked')])).toBe(true)
    expect(f.trace).toEqual(['open:null', 'open:blocked'])
    expect(f.ended).not.toHaveBeenCalled()
    expect(f.ids).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
  })

  it('reads each eligible ending before its existing production ID and saves all cuts once', async () => {
    const f = await fixture()
    expect(await f.owner.recordQuit([
      input('null'), input('first'), input('blocked'), input('second'),
    ])).toBe(true)
    expect(f.trace).toEqual([
      'open:null', 'open:first', 'ended:first', 'id', 'open:blocked',
      'open:second', 'ended:second', 'id', 'save',
    ])
    expect(f.save).toHaveBeenCalledOnce()
    expect(f.ids).toHaveBeenCalledTimes(2)
    const cuts = f.disk().cuts
    expect(Object.keys(cuts)).toEqual(['older', 'first', 'second'])
    expect(cuts['older']).toEqual(prior)
    for (const conversation of ['first', 'second']) {
      expect(cuts[conversation]).toMatchObject({
        turn: 'turn-' + conversation, generation: 7, kind: 'quit', inARow: 0,
        provider: 'claude', profile: 'fern', expected: 'known-account',
        aPersonStartedIt: true, cutAt: 456, at: 456, state: 'pending',
      })
      expect(cuts[conversation]?.noticeId).toMatch(/^msg_[0-9a-f-]{36}$/)
    }
    expect(cuts['first']?.noticeId).not.toBe(cuts['second']?.noticeId)
  })

  it('stops on an open-turn fault without sampling an ID for that or later rows', async () => {
    const f = await fixture()
    const before = await f.owner.snapshot()
    f.open.mockImplementation((conversation) => {
      f.trace.push('open:' + conversation)
      if (conversation === 'fault') throw new Error('open-turn failed')
      return openTurn(conversation)
    })
    expect(await f.owner.recordQuit([input('first'), input('fault'), input('later')])).toBe(false)
    expect(f.trace).toEqual(['open:first', 'ended:first', 'id', 'open:fault'])
    expect(f.ids).toHaveBeenCalledOnce()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
    expect(f.warning).toHaveBeenCalledWith(
      'runtime host could not keep the turns its quit cuts: open-turn failed',
    )
  })

  it('stops on an ending-read fault before that ID or any later open-turn read', async () => {
    const f = await fixture()
    const before = await f.owner.snapshot()
    f.ended.mockImplementation((conversation) => {
      f.trace.push('ended:' + conversation)
      throw new Error('ending failed')
    })
    expect(await f.owner.recordQuit([input('first'), input('later')])).toBe(false)
    expect(f.trace).toEqual(['open:first', 'ended:first'])
    expect(f.ids).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
    expect(f.warning).toHaveBeenCalledWith(
      'runtime host could not keep the turns its quit cuts: ending failed',
    )
  })

  it.each([1, 2])('keeps the old book and makes no partial save when eligible ID %i fails', async (failAt) => {
    const f = await fixture()
    const before = await f.owner.snapshot()
    let called = 0
    f.ids.mockImplementation(() => {
      f.trace.push('id')
      if (++called === failAt) throw new Error('notice ID failed')
      return productionNewNoticeId()
    })
    expect(await f.owner.recordQuit([input('first'), input('second'), input('later')])).toBe(false)
    expect(f.ids).toHaveBeenCalledTimes(failAt)
    expect(f.trace).toEqual(failAt === 1
      ? ['open:first', 'ended:first', 'id']
      : ['open:first', 'ended:first', 'id', 'open:second', 'ended:second', 'id'])
    expect(f.save).not.toHaveBeenCalled()
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
    expect(f.warning).toHaveBeenCalledWith(
      'runtime host could not keep the turns its quit cuts: notice ID failed',
    )
  })

  it('retains the existing final-save warning/false result and old run state on save failure', async () => {
    const f = await fixture()
    const before = await f.owner.snapshot()
    f.save.mockImplementation(() => { f.trace.push('save'); throw new Error('save failed') })
    expect(await f.owner.recordQuit([input('first'), input('second')])).toBe(false)
    expect(f.trace).toEqual([
      'open:first', 'ended:first', 'id', 'open:second', 'ended:second', 'id', 'save',
    ])
    expect(f.save).toHaveBeenCalledOnce()
    expect(await f.owner.snapshot()).toEqual(before)
    expect(f.disk()).toEqual(before.kept)
    expect(f.warning).toHaveBeenCalledWith('runtime host could not keep the turns it cut: save failed')
  })
})
