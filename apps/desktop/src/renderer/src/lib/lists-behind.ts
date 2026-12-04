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
 * The lists an answer leaves partial only because a newer write landed while it was read: nothing
 * in them failed to be read, and the next look is already owed.
 */
export function listsOnlyBehind(covers: PersonsCovers | undefined): WaitingList[] {
  if (covers === undefined) return []
  return (Object.keys(READS) as WaitingList[]).filter((list) => {
    const read = READS[list].flatMap((part) => covers[part] ?? [])
    return (
      read.some((one) => !one.complete) && read.every((one) => one.complete || one.behind === true)
    )
  })
}
