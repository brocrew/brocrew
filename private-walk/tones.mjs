// Made-up speech: every "word" is a pair of tones of its own, so what was recorded can be read back without a recogniser.
import { writeFileSync } from 'node:fs'
const LOW = Array.from({ length: 11 }, (_, i) => 500 + i * 50), HIGH = Array.from({ length: 11 }, (_, i) => 1300 + i * 100), RATE = 48_000, LASTS = 0.3, EVERY = 0.55, GROUP = 9
const name = (n) => `w${String(n).padStart(3, '0')}`
/** Seconds of quiet after a group of nine words: usually two, once seven, once longer than a whole piece. */
const PAUSES = [2.2, 2.2, 7, 2.2, 12, 2.2, 2.2, 2.2, 2.2, 2.2, 2.2]
export const plan = []
{ let at = 0.2; for (const pause of PAUSES) { for (let i = 0; i < GROUP; i++) { plan.push({ word: name(plan.length), at, ends: at + LASTS }); at += EVERY } at += pause } }
export const writeSpeech = (file) => {
  const samples = Math.ceil((plan.at(-1).ends + 2) * RATE), sound = Buffer.alloc(44 + samples * 2)
  sound.write('RIFF', 0); sound.writeUInt32LE(36 + samples * 2, 4); sound.write('WAVEfmt ', 8); sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22); sound.writeUInt32LE(RATE, 24); sound.writeUInt32LE(RATE * 2, 28); sound.writeUInt16LE(2, 32); sound.writeUInt16LE(16, 34); sound.write('data', 36); sound.writeUInt32LE(samples * 2, 40)
  plan.forEach(({ at }, n) => { const l = LOW[n % 11], h = HIGH[Math.floor(n / 11)], from = Math.round(at * RATE), long = LASTS * RATE; for (let i = 0; i < long; i++) { const edge = Math.min(1, i / 480, (long - i) / 480); sound.writeInt16LE(Math.round(edge * 8000 * (Math.sin((2 * Math.PI * l * i) / RATE) + Math.sin((2 * Math.PI * h * i) / RATE))), 44 + (from + i) * 2) } })
  writeFileSync(file, sound)
}
/** The words in raw sound: 16 bit, one channel, 16,000 a second. A word counts from about 0.13 s of it. */
export const hear = (raw) => {
  const N = 512, frames = Math.floor(raw.length / 2 / N), power = (at, f) => { const c = 2 * Math.cos((2 * Math.PI * f) / 16_000); let a = 0, b = 0; for (let i = 0; i < N; i++) { const x = raw.readInt16LE((at + i) * 2) / 32768 + c * a - b; b = a; a = x } return (a * a + b * b - c * a * b) / (N * N) }
  const best = (at, all) => all.map((f) => power(at, f)).reduce((m, p, i) => (p > m.p ? { p, i } : m), { p: 0, i: -1 }), words = []; let last = -1, run = 0
  for (let k = 0; k < frames; k++) { const l = best(k * N, LOW), h = best(k * N, HIGH), n = l.p > 1e-5 && h.p > 1e-5 ? h.i * 11 + l.i : -1; run = n === last ? run + 1 : 1; last = n; if (n >= 0 && run === 4) words.push(name(n)) }
  return words
}
