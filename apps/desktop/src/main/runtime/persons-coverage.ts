import type { Coverage } from '../../shared/data-version'
import {
  PERSONS_PARTS,
  PERSONS_ROW_KEY,
  type PersonsPart,
  type PersonsQueue,
} from '../../shared/persons-published'
import { everyRowWasRead } from './host-split/workspace-answers'

/**
 * Each part's coverage under one stamp: complete, partial with the rows it holds, or refused.
 * Questions and decisions are read from the worker's snapshot and filtered only by what is
 * archived, so a later write that overtook the snapshot leaves them complete while the archive
 * filter still matches the snapshot: the next look reads the write. The other parts mix that
 * snapshot with live state, so an overtaken snapshot leaves them partial. Under such a write a
 * part whose every row was read is behind: nothing failed to be read, and what the write added
 * is not in it yet.
 */
export function personsCoverage(
  parts: Omit<PersonsQueue, 'published'>,
  overtaken: boolean,
  archiveMatches: boolean,
): Record<PersonsPart, Coverage> {
  const covers = {} as Record<PersonsPart, Coverage>
  for (const part of PERSONS_PARTS) {
    const value = parts[part]
    const key = PERSONS_ROW_KEY[part] as (row: unknown) => string
    if (value === null) {
      covers[part] = { population: 'persons', scope: part, complete: false, ids: [] }
      continue
    }
    const whole = everyRowWasRead(value)
    const behind = whole && overtaken ? { behind: true as const } : {}
    covers[part] =
      whole && (!overtaken || (archiveMatches && (part === 'questions' || part === 'decisions')))
        ? { population: 'persons', scope: part, complete: true, ...behind }
        : {
            population: 'persons',
            scope: part,
            complete: false,
            ids: (value.rows as readonly unknown[]).map(key),
            ...behind,
          }
  }
  return covers
}
