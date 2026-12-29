import { appendDictation } from '../../../shared/voice'

/** Sound as every engine reads it without a decoder: 16 bit, one channel, this many a second. */
export const PIECE_RATE = 16_000
/** The longest piece a try sends; once one is full, its words stay and the next begins after it. */
export const PIECE_LONGEST = 10 * PIECE_RATE
/** Engines refuse less than a tenth of a second. */
export const PIECE_SHORTEST = PIECE_RATE / 10

/** The head of a WAV file: what follows is 16 bit, one channel, {@link PIECE_RATE} a second. */
const HEAD = 44

/** A piece of sound on its way, and what to do with its words once they are back. */
export interface Piece {
  /** A whole WAV file. */
  readonly sound: ArrayBuffer
  /** All the words so far with this piece's words. */
  heard(words: string): string
}

function wave(samples: number): DataView<ArrayBuffer> {
  const file = new DataView(new ArrayBuffer(HEAD + samples * 2))
  const text = (at: number, word: string): void => {
    for (let i = 0; i < word.length; i++) file.setUint8(at + i, word.charCodeAt(i))
  }
  text(0, 'RIFF')
  file.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  file.setUint32(16, 16, true)
  file.setUint16(20, 1, true)
  file.setUint16(22, 1, true)
  file.setUint32(24, PIECE_RATE, true)
  file.setUint32(28, PIECE_RATE * 2, true)
  file.setUint16(32, 2, true)
  file.setUint16(34, 16, true)
  text(36, 'data')
  file.setUint32(40, samples * 2, true)
  return file
}

/** From -1 to 1 as 16 bit. */
const asInteger = (sample: number): number => Math.round(Math.max(-1, Math.min(1, sample)) * 0x7fff)

/** Sound at {@link PIECE_RATE}, from -1 to 1, as a WAV file. */
export function soundFile(samples: Float32Array): ArrayBuffer {
  const file = wave(samples.length)
  for (let i = 0; i < samples.length; i++) file.setInt16(HEAD + i * 2, asInteger(samples[i]!), true)
  return file.buffer
}

/**
 * The sound of a recording going on, in pieces of at most {@link PIECE_LONGEST}: each try sends the
 * piece since the last full one, so the words keep coming however long one speaks, and no try sends
 * more than one piece.
 */
export function soundPieces() {
  const since: Int16Array[] = []
  let length = 0
  /** The words before the piece going on. */
  let kept = ''
  /** The words shown last, and whether the next piece begins after them. */
  let shown = ''
  let begins = false

  return {
    /** Sound at {@link PIECE_RATE}, from -1 to 1. */
    add(samples: Float32Array): void {
      const raw = new Int16Array(samples.length)
      for (let i = 0; i < samples.length; i++) raw[i] = asInteger(samples[i]!)
      since.push(raw)
      length += raw.length
    },
    /** The piece to send now, or null while there is too little of it. */
    take(): Piece | null {
      if (length < PIECE_SHORTEST) return null
      const full = length >= PIECE_LONGEST
      const count = Math.min(length, PIECE_LONGEST)
      const sound = wave(count)
      let at = 0
      for (const raw of since)
        for (let i = 0; i < raw.length && at < count; i++, at++)
          sound.setInt16(HEAD + at * 2, raw[i]!, true)
      if (full) {
        // The next piece begins where this one ends.
        let skip = count
        while (skip > 0 && skip >= since[0]!.length) skip -= since.shift()!.length
        if (skip > 0) since[0] = since[0]!.subarray(skip)
        length -= count
      }
      // After a full piece, even one whose words never came back: the words shown stay.
      if (begins) kept = shown
      begins = full
      const before = kept
      return { sound: sound.buffer, heard: (words) => (shown = appendDictation(before, words)) }
    },
  }
}
