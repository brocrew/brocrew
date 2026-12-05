import type { PersonsPart, PersonsQueue } from '../../../shared/persons-published'

/** How much of each part a queue answer carried. */
export type PersonsCovers = PersonsQueue['published']['covers']

/** The five lists of Waiting on you, in the order its pills draw them. */
export type WaitingList = 'questions' | 'todo' | 'approvals' | 'work' | 'reply'

/** The parts of a queue answer each Waiting on you list reads. */
const READS: Readonly<Record<WaitingList, readonly PersonsPart[]>> = {
  questions: ['questions', 'decisions'],
  todo: ['questions'],
  approvals: ['questions', 'decisions', 'instructionAsks', 'mcpServerRequests'],
  work: ['incidents', 'stalled', 'stopped'],
  reply: ['waitingOnWhoWrote'],
}

/**
 * The lists read while a newer write landed, with nothing in them that failed to be read: they may
 * not hold what the write added, and the next look is already owed.
 */
export function listsOnlyBehind(covers: PersonsCovers | undefined): WaitingList[] {
  if (covers === undefined) return []
  return (Object.keys(READS) as WaitingList[]).filter((list) => {
    const read = READS[list].flatMap((part) => covers[part] ?? [])
    return (
      read.some((one) => one.behind === true) &&
      read.every((one) => one.complete || one.behind === true)
    )
  })
}
