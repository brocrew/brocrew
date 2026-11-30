import { createHash } from 'node:crypto'
import { settleFixtureTurns } from '../lib/host-fixture'

/**
 * The hashing, settling and the shapes of the rig for
 * `a-kept-file-is-titled-by-its-bytes-and-listed-by-one-door.test.ts`, moved out of it unchanged.
 */
export const shaOf = (bytes: Buffer | string): string =>
  createHash('sha256').update(bytes).digest('hex')

// ─────────────────────────────────────────────────────────────────────────────────────────────
// The rig: a real host, a real ledger, the real toolsets, the Fake provider only
// ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A stretch of the event loop long enough for everything a provider row starts to have run: five
 * turns of `setImmediate` (each pump, and the flush a mark arms, run there) and a short timer.
 */
export const settle = (): Promise<void> => settleFixtureTurns(2, 30)

export type Answered = { structured: Record<string, unknown>; text: string }

/** One kept file as the tests know it: what was written, and the row the store gave it. */
export interface Kept {
  readonly id: string
  readonly name: string
  readonly content: string
}

/** The forest every §1 test reads: who holds what, and the seven files kept on it. */
export interface Forest {
  readonly carol: string
  readonly pm: string
  readonly aliKid: string
  readonly bobKid: string
  /** The PM's root label, read off the ledger — never hard-coded: every opened conversation takes a number. */
  readonly R: string
  /** Labels. */
  readonly label: { root: string; p1: string; p11: string; p2: string; p10: string }
  /** `work_…` ids. */
  readonly piece: { root: string; p1: string; p11: string; p2: string; p10: string }
  readonly file: {
    plan: Kept
    in1: Kept
    out1: Kept
    leaf: Kept
    out2: Kept
    out10: Kept
    carols: Kept
  }
}
