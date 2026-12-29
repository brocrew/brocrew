import { RATE } from './recording.js'

/** The engine is made for short recordings: a longer one is cut where it is quietest. */
const LEAST = 12 * RATE
const MOST = 25 * RATE
/** Never leaves less than this for the last piece; the engine is weak on very short ones. */
const LAST = 5 * RATE
const WINDOW = RATE / 5
const STEP = RATE / 20
/** With less sound than this the engine made up whole sentences; silence around it helps. */
const ENOUGH = 3 * RATE

function loudness(samples: Float32Array, at: number): number {
  let sum = 0
  for (let i = at; i < at + WINDOW; i++) sum += Math.abs(samples[i])
  return sum / WINDOW
}
function quietest(samples: Float32Array): number {
  const until = Math.min(MOST, samples.length - LAST) - WINDOW
  let best = LEAST
  let least = Infinity
  for (let at = LEAST; at <= until; at += STEP) {
    const now = loudness(samples, at)
    if (now < least) {
      least = now
      best = at
    }
  }
  return best + WINDOW / 2
}

/** Puts silence around a short piece, such as a "yes". */
export function withRoom(samples: Float32Array): Float32Array {
  if (samples.length >= ENOUGH) return samples
  const all = new Float32Array(ENOUGH)
  all.set(samples, Math.floor((ENOUGH - samples.length) / 2))
  return all
}

/** Cuts sound into pieces the engine takes. */
export async function* pieces(sound: AsyncIterable<Float32Array>): AsyncGenerator<Float32Array> {
  let held = new Float32Array(0)
  let parts: Float32Array[] = []
  let waiting = 0
  const join = () => {
    const all = new Float32Array(held.length + waiting)
    all.set(held)
    let at = held.length
    for (const part of parts) {
      all.set(part, at)
      at += part.length
    }
    held = all
    parts = []
    waiting = 0
  }
  function* cut(least: number) {
    while (held.length > least) {
      const at = quietest(held)
      const piece = held.slice(0, at)
      held = held.slice(at)
      yield piece
    }
  }
  for await (const part of sound) {
    parts.push(part)
    waiting += part.length
    // Enough to know that the cut leaves a good last piece.
    if (held.length + waiting > MOST + LAST) {
      join()
      yield* cut(MOST + LAST)
    }
  }
  join()
  yield* cut(MOST)
  if (held.length) yield held
}

/** One piece as a WAV file, which the engine's program reads. */
export function wav(samples: Float32Array): Buffer {
  const file = Buffer.alloc(44 + samples.length * 2)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + samples.length * 2, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(1, 22)
  file.writeUInt32LE(RATE, 24)
  file.writeUInt32LE(RATE * 2, 28)
  file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((sample, at) =>
    file.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), 44 + at * 2),
  )
  return file
}
