import { expect, it } from 'vitest'
import {
  PIECE_LONGEST,
  PIECE_RATE,
  PIECE_SHORTEST,
  soundPieces,
} from '../src/renderer/src/lib/sound-pieces'

/** `seconds` of sound, each sample saying which second it belongs to. */
const sound = (seconds: number, from = 0) =>
  Float32Array.from({ length: seconds * PIECE_RATE }, (_, i) => (from + i / PIECE_RATE) / 100)
const samples = (piece: ArrayBuffer) => (piece.byteLength - 44) / 2
const first = (piece: ArrayBuffer) => new DataView(piece).getInt16(44, true)

it('sends nothing while there is less sound than an engine takes', () => {
  const pieces = soundPieces()
  pieces.add(new Float32Array(PIECE_SHORTEST - 1))
  expect(pieces.take()).toBeNull()
  pieces.add(new Float32Array(1))
  expect(samples(pieces.take()!.sound)).toBe(PIECE_SHORTEST)
})

it('writes a WAV file of 16 bit, one channel, 16,000 a second, clipped at full loudness', () => {
  const pieces = soundPieces()
  pieces.add(Float32Array.from({ length: PIECE_SHORTEST }, (_, i) => [1, -1, 2, -2, 0.5][i % 5]!))
  const raw = new DataView(pieces.take()!.sound)
  const word = (at: number) => String.fromCharCode(...new Uint8Array(raw.buffer, at, 4))
  expect([word(0), word(8), word(12), word(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
  expect(raw.getUint32(4, true)).toBe(raw.byteLength - 8)
  expect(raw.getUint32(16, true)).toBe(16)
  expect([raw.getUint16(20, true), raw.getUint16(22, true)]).toEqual([1, 1])
  expect([raw.getUint32(24, true), raw.getUint32(28, true)]).toEqual([PIECE_RATE, PIECE_RATE * 2])
  expect([raw.getUint16(32, true), raw.getUint16(34, true)]).toEqual([2, 16])
  expect(raw.getUint32(40, true)).toBe(PIECE_SHORTEST * 2)
  expect([0, 1, 2, 3, 4].map((i) => raw.getInt16(44 + i * 2, true))).toEqual([
    32767, -32767, 32767, -32767, 16384,
  ])
})

it('sends the piece grown since the last full one, and keeps the words of a full piece', () => {
  const pieces = soundPieces()
  pieces.add(sound(4))
  const early = pieces.take()!
  expect(samples(early.sound)).toBe(4 * PIECE_RATE)
  expect(early.heard(' Bread ')).toBe('Bread')
  pieces.add(sound(8, 4))
  // Twelve seconds: the piece is full at ten, and the two after it wait for the next.
  const full = pieces.take()!
  expect(samples(full.sound)).toBe(PIECE_LONGEST)
  expect(full.heard('Bread at eight')).toBe('Bread at eight')
  const next = pieces.take()!
  expect(samples(next.sound)).toBe(2 * PIECE_RATE)
  expect(first(next.sound)).toBe(Math.round(0.1 * 0x7fff))
  expect(next.heard('please')).toBe('Bread at eight please')
})

it('goes on for as long as one speaks, never more than one full piece at a time', () => {
  const pieces = soundPieces()
  const heard: string[] = []
  for (let second = 0; second < 300; second += 2) {
    pieces.add(sound(2, second))
    const piece = pieces.take()!
    expect(samples(piece.sound)).toBeLessThanOrEqual(PIECE_LONGEST)
    heard.push(piece.heard(`w${second}`))
  }
  // A full piece every ten seconds, each piece's words after the words of the full ones.
  expect(heard.at(-1)).toBe(
    [...Array.from({ length: 29 }, (_, i) => `w${i * 10 + 8}`), 'w298'].join(' '),
  )
})

it('keeps the words shown when the full piece gives none back, and goes on after them', () => {
  const pieces = soundPieces()
  const said = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => `w${from + i}`).join(' ')
  for (let second = 1; second <= 9; second++) {
    pieces.add(sound(1, second - 1))
    pieces.take()!.heard(said(1, second))
  }
  pieces.add(sound(1, 9))
  // The full piece: its answer never comes.
  pieces.take()
  pieces.add(sound(1, 10))
  expect(pieces.take()!.heard('w11')).toBe(`${said(1, 9)} w11`)
})

it('leaves a gap where a full piece gave no words, and goes on after it', () => {
  const pieces = soundPieces()
  pieces.add(sound(10))
  expect(pieces.take()!.heard('Bread')).toBe('Bread')
  pieces.add(sound(10, 10))
  // Its words never came back.
  pieces.take()
  pieces.add(sound(1, 20))
  const after = pieces.take()!
  expect(first(after.sound)).toBe(Math.round(0.2 * 0x7fff))
  expect(after.heard('now')).toBe('Bread now')
})
