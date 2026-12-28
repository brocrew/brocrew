import { describe, expect, it } from 'vitest'
import { shown } from '../ui/states.js'

const total = 1_641_718_560
const view = (speech: object, more = {}) => ({ speech: { total, ...speech }, uses: 3, ...more })
const labels = (state: { buttons?: string[][] }) => (state.buttons ?? []).map(([label]) => label)

describe('the settings page', () => {
  it('says the size on the button before anything is downloaded', () => {
    const state = shown(view({ state: 'none' }), false)
    expect(state.says).toEqual([
      'fihrIA, made for Darija mixed with French and English.',
      'Uses about 3 GB of memory while it works.',
    ])
    expect(state.buttons).toEqual([['Download 1.6 GB', 'download']])
  })
  it('shows how far it is, and offers to stop', () => {
    const state = shown(view({ state: 'downloading', done: 0.6e9 }), false)
    expect(state.says).toEqual(['Downloading… 0.6 of 1.6 GB'])
    expect(state.bar).toBeCloseTo(0.365, 2)
    expect(labels(state)).toEqual(['Stop'])
  })
  it('mentions the internet only when the connection was lost', () => {
    const stopped = (lost: boolean) => shown(view({ state: 'stopped', done: 0.9e9, lost }), false)
    expect(stopped(true).says).toEqual([
      'The download stopped at 0.9 of 1.6 GB. Check your internet connection.',
    ])
    expect(stopped(false).says).toEqual(['The download stopped at 0.9 of 1.6 GB.'])
    expect(labels(stopped(true))).toEqual(['Continue', 'Delete download'])
  })
  it('asks once before it deletes, and says what stops', () => {
    expect(labels(shown(view({ state: 'ready' }), false))).toEqual(['Delete download'])
    const asked = shown(view({ state: 'ready' }), true)
    expect(asked.says).toEqual([
      'Delete the download? Private Speech stops working until you download it again.',
    ])
    expect(asked.buttons).toEqual([
      ['Delete 1.6 GB', 'delete'],
      ['Cancel', 'keep'],
    ])
  })
  it('says how much room is missing', () => {
    const state = shown(view({ state: 'no-room', missing: 1.2e9 }), false)
    expect(state.says).toEqual(['Not enough disk space. Free up 1.2 GB.'])
    expect(labels(state)).toEqual(['Try again'])
  })
  it('offers a damaged download again', () => {
    expect(labels(shown(view({ state: 'damaged' }), false))).toEqual(['Download again'])
  })
  it('offers nothing where it can’t run, and warns where memory is short', () => {
    const none = shown(
      view({ state: 'none' }, { memory: { enough: false, needed: 8, here: 4 } }),
      false,
    )
    expect(none).toEqual({
      says: [
        "Private Speech can't run on this computer. It needs 8 GB of memory, and this one has 4.",
      ],
    })
    const tight = shown(
      view({ state: 'none' }, { memory: { enough: true, needed: 8, here: 12 } }),
      false,
    )
    expect(tight.says.at(-1)).toBe('This computer has 12, so other programs may get slow.')
    expect(labels(tight)).toEqual(['Download 1.6 GB'])
  })
  it('has something to say in every state', () => {
    for (const state of ['checking', 'deleting'])
      expect(shown(view({ state }), false)).toMatchObject({ bar: true })
  })
})
