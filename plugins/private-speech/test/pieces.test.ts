import { describe, expect, it } from 'vitest'
import { pieces, wav, withRoom } from '../src/pieces.js'
import { RATE } from '../src/recording.js'

/** Noise as loud as speech, with silence where the ranges say so. */
function speech(seconds: number, quiet: Array<[from: number, to: number]> = []) {
  return Float32Array.from({ length: seconds * RATE }, (_, at) =>
    quiet.some(([from, to]) => at >= from * RATE && at < to * RATE) ? 0 : at % 2 ? 0.1 : -0.1,
  )
}
async function cut(sound: Float32Array) {
  const parts = (async function* () {
    for (let at = 0; at < sound.length; at += 960) yield sound.subarray(at, at + 960)
  })()
  const made: number[] = []
  for await (const piece of pieces(parts)) made.push(piece.length / RATE)
  return made
}

describe('pieces', () => {
  it('leaves a short recording whole', async () => {
    expect(await cut(speech(20))).toEqual([20])
  })
  it('cuts a long one in its pauses, and loses nothing', async () => {
    const made = await cut(
      speech(60, [
        [20, 21],
        [40, 41],
      ]),
    )
    expect(made).toHaveLength(3)
    expect(made[0]).toBeGreaterThan(20)
    expect(made[0]).toBeLessThan(21)
    expect(made.reduce((sum, one) => sum + one)).toBeCloseTo(60)
  })
  it('never leaves a tiny last piece', async () => {
    for (const seconds of [25.2, 26, 30, 50.4, 51])
      for (const one of await cut(speech(seconds))) {
        expect(one).toBeGreaterThanOrEqual(4.9)
        expect(one).toBeLessThanOrEqual(25)
      }
  })
  it('keeps what was said quietly', async () => {
    expect(await cut(speech(2).map((sample) => sample / 100))).toEqual([2])
    expect(await cut(new Float32Array(0))).toEqual([])
  })
  it('puts silence around a short one, and leaves the others alone', () => {
    const all = withRoom(speech(1))
    expect(all).toHaveLength(3 * RATE)
    expect(all.slice(RATE, 2 * RATE)).toEqual(speech(1))
    expect(all.filter(Boolean)).toHaveLength(RATE)
    const long = speech(3)
    expect(withRoom(long)).toBe(long)
  })
  it('writes sound the engine reads', () => {
    const file = wav(Float32Array.of(0, 0.5, -1, 1))
    expect(file.toString('latin1', 0, 4) + file.toString('latin1', 8, 12)).toBe('RIFFWAVE')
    expect(file.readUInt32LE(24)).toBe(RATE)
    expect([44, 46, 48, 50].map((at) => file.readInt16LE(at))).toEqual([0, 16384, -32768, 32767])
  })
})
