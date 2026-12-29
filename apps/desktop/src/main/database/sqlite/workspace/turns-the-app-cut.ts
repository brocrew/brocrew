import { randomUUID } from 'node:crypto'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../../db/connection'

/**
 * A cut's state is written before each step is taken, so a later launch reads "maybe done" and
 * does not repeat the step. A crash's cut takes a life's account only when that life's `launched`
 * row is the newest launch before the cut turn's first row.
 */

/** Why a cut was not, or will not be, continued. */
export type NotContinuedBecause =
  // Not a cut the app may continue.
  | 'too-old'
  | 'blocked'
  | 'not-cut'
  // Two automatic continuations of it came just before, in a row: a third cut waits for a person.
  | 'continued-twice'
  | 'elsewhere'
  | 'not-startable'
  | 'kept-stopped'
  // A service's cut turn with no piece to go on with.
  | 'a-service'
  // The account it ran on is unknown or differs from the current one.
  | 'account-not-known'
  | 'not-same-account'
  | 'not-same-account-cohort'
  // Newer work came first, or the conversation or its life was stopped.
  | 'overtaken'
  | 'stopped'
  // Its provider's usage limit holds: the words would wait past the moment they are true for.
  | 'limited'
  // A limit's: its reset is not known, or too far off to wait for, or it needs credits bought.
  | 'no-reset'
  | 'reset-too-far'
  | 'credits-required'
  // The continuation's start or handover failed, or a later launch could not confirm it.
  | 'start-failed'
  | 'start-uncertain'
  | 'never-queued'
  | 'handover-uncertain'

/**
 * Where a cut stands: `pending` → `starting` → `queued` → `sent`, or to an ending.
 * `starting` is written before this app starts a life for the cut, `queued` before the words
 * are held.
 */
export type CutState =
  'pending' | 'starting' | 'queued' | 'sent' | { readonly ended: NotContinuedBecause }

/** What cut a turn: this app's quit, a crash, its provider's program stopping, or a usage limit. */
export type CutKind = 'quit' | 'crash' | 'program' | 'limit'

export interface CutRecord {
  /** The cut turn's row, and the generation it is in. */
  readonly turn: string
  readonly generation: number
  readonly kind: CutKind
  /**
   * When it was cut. For a crash, the conversation's last recorded activity, or the turn's
   * opening when there is none.
   */
  readonly cutAt: number
  /** A limit's: when its provider said it resets, epoch ms. */
  readonly resetsAt?: number
  /**
   * How many automatic continuations of this conversation came just before this cut, in a row,
   * whatever cut each: `0` when the cut turn was not itself a continuation.
   */
  readonly inARow?: number
  readonly provider: Provider
  readonly profile: string
  /** The account the cut life ran on, frozen; `null` when it was not known. */
  readonly expected: string | null
  /** The id the words are held under, so holding them again is the same message. */
  readonly noticeId: string
  /** Whether a person's words started the cut turn: such conversations are woken first. */
  readonly aPersonStartedIt: boolean
  /** A quit's: what its provider still waited for, when nobody had answered. */
  readonly asked?: 'permission' | 'answer'
  readonly state: CutState
  /** When this record last changed, epoch ms. */
  readonly at: number
}

interface LifeRecord {
  /** When the life began, epoch ms. */
  readonly since: number
  /** Null only when the provider explicitly has no accounts. */
  readonly identity: string | null
  /** The generation and ordinal of the life's own `launched` row, as it was recorded. */
  readonly generation: number
  readonly launched: number
}

export interface KeptCuts {
  readonly lives: Readonly<Record<string, LifeRecord>>
  readonly cuts: Readonly<Record<string, CutRecord>>
}

export const NO_CUTS_KEPT: KeptCuts = { lives: {}, cuts: {} }

/** Rows kept per table: cuts trimmed by last change, lives by when the life began. */
const MAX_CUT_CONVERSATIONS = 500

/** How long an ended or sent cut is kept after its last change. */
const CUT_KEPT_FOR_MS = 7 * 24 * 60 * 60_000

/** A new id for the words a cut's continuation is held under: a held message's own shape. */
export const newNoticeId = (): string => `msg_${randomUUID()}`

/** Whether a cut has ended, sent or not. */
export function isFinal(state: CutState): boolean {
  return typeof state !== 'string' || state === 'sent'
}

/** What is kept, without the final cuts older than {@link CUT_KEPT_FOR_MS}. */
export function withoutOldCuts(kept: KeptCuts, now: number): KeptCuts {
  const cuts = Object.fromEntries(
    Object.entries(kept.cuts).filter(
      ([, one]) => !(isFinal(one.state) && now - one.at > CUT_KEPT_FOR_MS),
    ),
  )
  return { ...kept, cuts }
}

export interface CutsKept {
  read(): KeptCuts
  write(kept: KeptCuts): void
}

export function turnsTheAppCutIn(database: AppDatabase): CutsKept {
  const cuts = database.prepare('SELECT id, record FROM cut_turn')
  const lives = database.prepare('SELECT conversation_id AS id, record FROM cut_life')
  const rows = (statement: typeof cuts) =>
    Object.fromEntries(
      (statement.all() as { id: string; record: string }[]).map(({ id, record }) => [
        id,
        JSON.parse(record) as unknown,
      ]),
    )
  return {
    read: () => ({
      lives: rows(lives) as Record<string, LifeRecord>,
      cuts: rows(cuts) as Record<string, CutRecord>,
    }),
    write: database.transaction((kept: KeptCuts) => replaceCuts(database, kept)),
  }
}

function replaceCuts(database: AppDatabase, kept: KeptCuts): void {
  database.prepare('DELETE FROM cut_turn').run()
  database.prepare('DELETE FROM cut_life').run()
  const cut = database.prepare('INSERT INTO cut_turn (id, record, at) VALUES (?, ?, ?)')
  const life = database.prepare(
    'INSERT INTO cut_life (conversation_id, record, since) VALUES (?, ?, ?)',
  )
  for (const [id, one] of Object.entries(kept.cuts)) cut.run(id, JSON.stringify(one), one.at)
  for (const [id, one] of Object.entries(kept.lives)) life.run(id, JSON.stringify(one), one.since)
  database
    .prepare(
      'DELETE FROM cut_turn WHERE id NOT IN (SELECT id FROM cut_turn ORDER BY at DESC LIMIT ?)',
    )
    .run(MAX_CUT_CONVERSATIONS)
  database
    .prepare(
      `DELETE FROM cut_life WHERE conversation_id NOT IN
       (SELECT conversation_id FROM cut_life ORDER BY since DESC LIMIT ?)`,
    )
    .run(MAX_CUT_CONVERSATIONS)
}
