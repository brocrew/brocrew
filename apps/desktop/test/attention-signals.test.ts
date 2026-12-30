import { inflateSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { AttentionSignals, ATTENTION_SIGNAL_INTERVAL_MS } from '../src/main/attention-signals'
import { attentionOverlay, attentionOverlayLabel } from '../src/main/attention-overlay'

function native(platform = 'darwin') {
  const effects = {
    platform,
    isFocused: vi.fn(() => false),
    badge: vi.fn(),
    bounce: vi.fn(() => 7),
    cancelBounce: vi.fn(),
    flash: vi.fn(),
    overlay: vi.fn(),
  }
  let now = 0
  return {
    effects,
    signals: new AttentionSignals(effects, () => now),
    advance: () => {
      now += ATTENTION_SIGNAL_INTERVAL_MS
    },
  }
}
let arrival = 0
const update = (count: number, added = false, enabled = true) => ({
  count,
  arrival: added ? ++arrival : arrival,
  enabled,
})

describe('native signs for Waiting on you', () => {
  it('restores the launch badge without bouncing, even if the first reading says added', () => {
    const { effects, signals } = native()
    signals.update(update(3, true))
    expect(effects.badge).toHaveBeenLastCalledWith(3)
    expect(effects.bounce).not.toHaveBeenCalled()
  })

  it('bounces informationally only for a new item while unfocused', () => {
    const { effects, signals } = native()
    signals.update(update(2))
    signals.update(update(2))
    expect(effects.bounce).not.toHaveBeenCalled()
    signals.update(update(2, true))
    expect(effects.bounce).toHaveBeenCalledExactlyOnceWith('informational')
    effects.isFocused.mockReturnValue(true)
    signals.update(update(3, true))
    expect(effects.bounce).toHaveBeenCalledTimes(1)
    signals.focused()
    expect(effects.cancelBounce).toHaveBeenCalledExactlyOnceWith(7)
  })

  it('keeps the full badge count, clears at zero, and cancels an outstanding bounce', () => {
    const { effects, signals } = native()
    signals.update(update(1))
    signals.update(update(19, true))
    expect(effects.badge).toHaveBeenLastCalledWith(19)
    signals.update(update(0))
    expect(effects.badge).toHaveBeenLastCalledWith(0)
    expect(effects.cancelBounce).toHaveBeenLastCalledWith(7)
  })

  it.each(['darwin', 'win32', 'linux'])('off clears every native sign on %s', (platform) => {
    const { effects, signals } = native(platform)
    signals.update(update(1))
    signals.update(update(2, true))
    signals.update(update(5, true, false))
    expect(platform === 'win32' ? effects.overlay : effects.badge).toHaveBeenLastCalledWith(0)
    if (platform === 'win32') expect(effects.flash).toHaveBeenLastCalledWith(false)
    if (platform === 'darwin') expect(effects.cancelBounce).toHaveBeenCalledWith(7)
    effects.bounce.mockClear()
    effects.flash.mockClear()
    signals.update(update(6, true, false))
    expect(effects.bounce).not.toHaveBeenCalled()
    expect(effects.flash).not.toHaveBeenCalledWith(true)
    signals.update(update(6, true, true))
    expect(effects.bounce).not.toHaveBeenCalled()
    expect(effects.flash).not.toHaveBeenCalledWith(true)
  })

  it('flashes Windows until focus, and clears an overlay at zero and when the signs are turned off', () => {
    const { effects, signals } = native('win32')
    signals.update(update(1, true))
    expect(effects.flash).not.toHaveBeenCalledWith(true)
    signals.update(update(2, true))
    expect(effects.flash).toHaveBeenLastCalledWith(true)
    signals.update(update(2))
    expect(effects.flash).toHaveBeenLastCalledWith(true)
    signals.focused()
    expect(effects.flash).toHaveBeenLastCalledWith(false)
    signals.update(update(0))
    expect(effects.overlay).toHaveBeenLastCalledWith(0)
    signals.update(update(9))
    signals.update(update(0, false, false))
    expect(effects.overlay).toHaveBeenLastCalledWith(0)
    expect(effects.badge).not.toHaveBeenCalled()
  })

  it('only sets the supported Linux badge, without a summons', () => {
    const { effects, signals } = native('linux')
    signals.update(update(1))
    signals.update(update(2, true))
    expect(effects.badge).toHaveBeenLastCalledWith(2)
    expect(effects.bounce).not.toHaveBeenCalled()
    expect(effects.flash).not.toHaveBeenCalled()
    expect(effects.overlay).not.toHaveBeenCalled()
  })
})

describe('how much waits on the person, counted in main', () => {
  it('takes the first count of a run as the baseline, and bounces only for a rise', () => {
    const { effects, signals } = native()
    signals.counted(3, true)
    expect(effects.badge).toHaveBeenLastCalledWith(3)
    expect(effects.bounce).not.toHaveBeenCalled()
    signals.counted(2, true)
    expect(effects.badge).toHaveBeenLastCalledWith(2)
    expect(effects.bounce).not.toHaveBeenCalled()
    signals.counted(3, true)
    expect(effects.bounce).toHaveBeenCalledExactlyOnceWith('informational')
  })

  it('bounces for a new question that comes as other work moves on, though the sum stays', () => {
    const { effects, signals, advance } = native()
    signals.counted(1, true, 0, 0)
    signals.counted(1, true, 0, 1)
    expect(effects.bounce).toHaveBeenCalledTimes(1)
    advance()
    signals.counted(1, true, 0, 0)
    // Questions that couldn't be read for a while are not new when they come back.
    signals.counted(1, true, 1, 0)
    signals.counted(1, true, 0, 1)
    expect(effects.bounce).toHaveBeenCalledTimes(1)
  })

  it('goes on counting and bouncing with no window, which only the badge and the bounce are', () => {
    const { effects, signals, advance } = native()
    effects.isFocused.mockReturnValue(false)
    signals.counted(0, true)
    advance()
    signals.counted(1, true)
    expect(effects.badge).toHaveBeenLastCalledWith(1)
    expect(effects.bounce).toHaveBeenCalledTimes(1)
    advance()
    signals.counted(0, true)
    expect(effects.badge).toHaveBeenLastCalledWith(0)
    expect(effects.cancelBounce).toHaveBeenCalledWith(7)
  })

  it('a count that rises while the app is focused does not bounce', () => {
    const { effects, signals } = native()
    signals.counted(0, true)
    effects.isFocused.mockReturnValue(true)
    signals.counted(1, true)
    expect(effects.bounce).not.toHaveBeenCalled()
    expect(effects.badge).toHaveBeenLastCalledWith(1)
  })

  it('turning the signs off clears them, and turning them on shows the count with no bounce', () => {
    const { effects, signals } = native()
    signals.counted(1, true)
    signals.counted(2, true)
    expect(effects.bounce).toHaveBeenCalledTimes(1)
    signals.preferenceChanged(false)
    expect(effects.badge).toHaveBeenLastCalledWith(0)
    signals.counted(4, false)
    expect(effects.badge).toHaveBeenLastCalledWith(0)
    expect(effects.bounce).toHaveBeenCalledTimes(1)
    signals.preferenceChanged(true)
    expect(effects.badge).toHaveBeenLastCalledWith(4)
    expect(effects.bounce).toHaveBeenCalledTimes(1)
  })

  it('flashes and overlays on Windows, from the same counts', () => {
    const { effects, signals } = native('win32')
    signals.counted(1, true)
    signals.counted(2, true)
    expect(effects.overlay).toHaveBeenLastCalledWith(2)
    expect(effects.flash).toHaveBeenLastCalledWith(true)
    signals.counted(0, true)
    expect(effects.overlay).toHaveBeenLastCalledWith(0)
    expect(effects.flash).toHaveBeenLastCalledWith(false)
  })
})

it('main consumes replays and focused/rate-limited arrivals, with no delayed summons', () => {
  const { effects, signals, advance } = native()
  signals.update({ enabled: true, count: 1, arrival: 0 })
  const first = { enabled: true, count: 1, arrival: 1 }
  signals.update(first)
  advance()
  signals.update(first)
  expect(effects.bounce).toHaveBeenCalledTimes(1)
  signals.update({ ...first, arrival: 2 })
  signals.update({ ...first, arrival: 3 })
  expect(effects.bounce).toHaveBeenCalledTimes(2)
  advance()
  signals.update({ ...first, arrival: 3 })
  expect(effects.bounce).toHaveBeenCalledTimes(2)
  effects.isFocused.mockReturnValue(true)
  signals.update({ ...first, arrival: 4 })
  effects.isFocused.mockReturnValue(false)
  signals.update({ ...first, arrival: 4 })
  expect(effects.bounce).toHaveBeenCalledTimes(2)
  signals.update({ ...first, arrival: 5 })
  expect(effects.bounce).toHaveBeenCalledTimes(3)
})

function decode(png: Buffer | null): Buffer {
  if (png === null) throw new Error('An overlay was expected.')
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  expect(png.readUInt32BE(16)).toBe(16)
  expect(png.readUInt32BE(20)).toBe(16)
  const length = png.readUInt32BE(33)
  expect(png.subarray(37, 41).toString()).toBe('IDAT')
  const pixels = inflateSync(png.subarray(41, 41 + length))
  expect(pixels.length).toBe(16 * 65)
  return pixels
}

it('Windows overlays are cleared at zero, show 1, and use 9+ above nine', () => {
  expect(attentionOverlay(0)).toBeNull()
  expect(attentionOverlayLabel(0)).toBe('')
  expect(attentionOverlayLabel(1)).toBe('1')
  expect(attentionOverlayLabel(9)).toBe('9')
  expect(attentionOverlayLabel(10)).toBe('9+')
  expect(attentionOverlayLabel(100)).toBe('9+')
  const one = decode(attentionOverlay(1))
  const ninePlus = decode(attentionOverlay(10))
  expect(one).not.toEqual(ninePlus)
  // The centered 1 is drawn at double size; 9+ has two distinct glyphs.
  const white = (pixels: Buffer, x: number, y: number) => [
    ...pixels.subarray(y * 65 + 1 + x * 4, y * 65 + 5 + x * 4),
  ]
  expect(white(one, 7, 3)).toEqual([255, 255, 255, 255])
  expect(white(ninePlus, 4, 5)).toEqual([255, 255, 255, 255])
  expect(white(ninePlus, 9, 6)).toEqual([255, 255, 255, 255])
  expect([...ninePlus.subarray(1, 5)]).toEqual([0, 0, 0, 0])
})
