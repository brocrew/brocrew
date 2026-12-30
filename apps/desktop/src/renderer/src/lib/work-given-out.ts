import type { WorkGivenOut } from '../../../shared/task-contracts'
import { agentName, type AgentIdentity } from '../../../shared/runtime-ipc'
import { agoWords } from './clock'
import { workReading, type WorkReading } from './work-report'

/** One piece of work a conversation gave out, in the words a row of it shows. */
export interface WorkGivenOutRow extends WorkReading {
  /** The piece's id: the row's key, never drawn. */
  readonly piece: string
  /** Who it was given to, by name; by its short name where this window has not heard of it yet. */
  readonly who: string
  /** The piece's title, whole. */
  readonly said: string
  /** The conversation that holds it, which a press on the row opens. */
  readonly holder: string
  /** How long ago it was given out. */
  readonly given: string
}

/** The state's words are `workReading`'s, as in every other place that shows a piece. */
export function givenWorkRow(
  row: WorkGivenOut,
  {
    identities,
    now,
  }: {
    /** Null until they are read. */
    readonly identities: readonly AgentIdentity[] | null
    readonly now: number
  },
): WorkGivenOutRow {
  return {
    ...workReading(row),
    piece: row.piece,
    who: agentName(row.givenToProfile, identities),
    holder: row.holder,
    said: row.title,
    given: agoWords(row.givenAt, now),
  }
}
