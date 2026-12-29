import { describe, expect, it } from 'vitest'
import { shown } from '../ui/states.js'

const total = 1_641_718_560
const uses = { speech: 3, voices: 4 }
const view = (speech: object) => ({ speech: { total, ...speech }, uses })
const labels = (state: { buttons?: string[][] }) => (state.buttons ?? []).map(([label]) => label)

describe('the settings page', () => {
  it('says the size on the button before anything is downloaded', () => {
    const state = shown('speech', view({ state: 'none' }), false)
    expect(state.says).toEqual([
      'For dictation. Made for Darija mixed with French and English.',
      'Uses about 3 GB of memory while it works.',
    ])
    expect(state.buttons).toEqual([['Download 1.6 GB', 'download']])
  })
  it('shows how far it is, and offers to stop', () => {
    const state = shown('speech', view({ state: 'downloading', done: 0.6e9 }), false)
    expect(state.says).toEqual(['Downloading… 0.6 of 1.6 GB'])
    expect(state.bar).toBeCloseTo(0.365, 2)
    expect(labels(state)).toEqual(['Stop'])
  })
  it('mentions the internet only when the connection was lost', () => {
    const stopped = (lost: boolean) =>
      shown('speech', view({ state: 'stopped', done: 0.9e9, lost }), false)
    expect(stopped(true).says).toEqual([
      'The download stopped at 0.9 of 1.6 GB. Check your internet connection.',
    ])
    expect(stopped(false).says).toEqual(['The download stopped at 0.9 of 1.6 GB.'])
    expect(labels(stopped(true))).toEqual(['Continue', 'Delete download'])
  })
  it('asks once before it deletes, and says what stops', () => {
    expect(labels(shown('speech', view({ state: 'ready' }), false))).toEqual(['Delete download'])
    const asked = shown('speech', view({ state: 'ready' }), true)
    expect(asked.says).toEqual([
      'Delete the download? Dictation with Private Speech stops working until you download it again.',
    ])
    expect(asked.buttons).toEqual([
      ['Delete 1.6 GB', 'delete'],
      ['Cancel', 'keep'],
    ])
  })
  it('does not say that something stops which never worked', () => {
    const asked = shown('speech', view({ state: 'stopped', done: 0.9e9, lost: false }), true)
    expect(asked.says).toEqual(['Delete the download?'])
    expect(labels(asked)).toEqual(['Delete 0.9 GB', 'Cancel'])
  })
  it('says how much room is missing', () => {
    const state = shown('speech', view({ state: 'no-room', missing: 1.2e9 }), false)
    expect(state.says).toEqual(['Not enough disk space. Free up 1.2 GB.'])
    expect(labels(state)).toEqual(['Try again'])
  })
  it('offers a damaged download again', () => {
    const damaged = (done: number) =>
      labels(shown('speech', view({ state: 'damaged', done }), false))
    expect(damaged(0)).toEqual(['Download again'])
    // What arrived whole is kept, and can be deleted.
    expect(damaged(1e9)).toEqual(['Download again', 'Delete download'])
  })
  it('shows that the download is being checked', () => {
    expect(shown('speech', view({ state: 'checking' }), false)).toMatchObject({ bar: true })
  })
  it('speaks of the voices in the part about voices', () => {
    const voices = (now: object) => ({ voices: { total: 3_573_505_568, ...now }, uses })
    const none = shown('voices', voices({ state: 'none' }), false)
    expect(none.says).toEqual([
      'Agents speak to you, with voices they choose.',
      'Uses about 4 GB of memory while they speak. May be slow on smaller Macs.',
    ])
    expect(labels(none)).toEqual(['Download 3.6 GB'])
    expect(labels(shown('voices', voices({ state: 'ready' }), false))).toEqual(['Delete voices'])
    // The list of voices stands aside while the person is asked.
    const ready = (asking: boolean) => shown('voices', voices({ state: 'ready' }), asking).ready
    expect([ready(false), ready(true)]).toEqual([true, undefined])
    expect(shown('voices', voices({ state: 'ready' }), true).says).toEqual([
      "Delete the voices? Agents and Read aloud can't use them until you download them again.",
    ])
  })
})
