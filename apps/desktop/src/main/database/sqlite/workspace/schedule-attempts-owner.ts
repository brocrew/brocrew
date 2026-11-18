import { theJobOfAMaking } from '../../../runtime/schedule-evidence'
import { theSameIsSaid } from '../../../runtime/schedule-notices'
import { recordScheduleAdmission } from '../../../../shared/schedule-wake-admission'
import { MAX_ATTEMPTS_A_CONVERSATION, NO_ATTEMPTS_KEPT } from '../../../schedule-attempts-file'
import type { AttemptsKept, ConversationAttempts, KeptAttempts } from '../../workspace'

const NOTHING_DONE_FOR_ITS_JOBS: ConversationAttempts = {
  attempts: [],
  admittedAt: null,
  told: [],
  runs: {},
  notStartedSaid: {},
  at: 0,
}

/** The existing host book; named mutations read and save its latest state without suspension. */
export function createScheduleAttemptsOwner(
  read: () => KeptAttempts,
  write: (kept: KeptAttempts) => void,
): AttemptsKept {
  let kept: KeptAttempts | undefined
  const current = (): KeptAttempts => {
    if (kept !== undefined) return kept
    try {
      kept = read()
    } catch (error) {
      kept = NO_ATTEMPTS_KEPT
      throw error
    }
    return kept
  }
  const of = (conversation: string): ConversationAttempts =>
    current().conversations[conversation] ?? NOTHING_DONE_FOR_ITS_JOBS
  const withRecord = (conversation: string, record: ConversationAttempts): KeptAttempts => ({
    conversations: {
      ...current().conversations,
      [conversation]: { ...record, told: record.told.slice(-MAX_ATTEMPTS_A_CONVERSATION) },
    },
  })
  const keep = (conversation: string, record: ConversationAttempts): void => {
    kept = withRecord(conversation, record)
    write(kept)
  }
  return {
    async read() {
      return current()
    },
    async write(next) {
      write(next)
      kept = undefined
    },
    async of(conversation) {
      return of(conversation)
    },
    async recordExternalStart(conversation, admission, runs, now) {
      const before = of(conversation)
      const recordedRuns = { ...before.runs }
      for (const run of runs) {
        if (run.startAt > now) continue
        recordedRuns[run.making] = {
          runAt: run.runAt,
          startedAt: now,
          unanswered: run.unanswered - 1,
        }
      }
      keep(conversation, {
        ...before,
        attempts: recordScheduleAdmission(admission, now),
        admittedAt: now,
        runs: recordedRuns,
        at: now,
      })
    },
    async recordTold(conversation, words, now) {
      if (words.length === 0) return
      const before = of(conversation)
      const known = new Set(before.told.map((one) => one.id))
      keep(conversation, {
        ...before,
        told: [...before.told, ...words.filter((one) => !known.has(one.id))],
        at: now,
      })
    },
    async settleNotices(conversation, notices, now) {
      if (notices.length === 0) return
      const before = of(conversation)
      keep(conversation, { ...before, told: [...before.told, ...notices], at: now })
    },
    async markResetUnrecorded(conversation, at) {
      keep(conversation, { ...of(conversation), resetUnmarkedAt: at, at })
    },
    async noteNotStarted(conversation, said, now) {
      const before = of(conversation)
      if (theSameIsSaid(said, before.notStartedSaid)) return
      keep(conversation, { ...before, notStartedSaid: said, at: now })
    },
    async forgetJobs(conversation, named, now) {
      const before = current().conversations[conversation]
      if (before === undefined) return
      const names = new Set(named)
      const stillNamed = (making: string): boolean =>
        names.has(theJobOfAMaking(making)?.job ?? '')
      const told = before.told.filter((one) => stillNamed(one.of))
      const runs = Object.entries(before.runs).filter(([making]) => stillNamed(making))
      if (told.length === before.told.length && runs.length === Object.keys(before.runs).length)
        return
      keep(conversation, { ...before, told, runs: Object.fromEntries(runs), at: now })
    },
    async reserveStart(conversation, admission, runs, now, reservedBefore) {
      const before = reservedBefore ?? of(conversation)
      const recordedRuns = { ...before.runs }
      for (const run of runs) {
        if (run.startAt > now) continue
        recordedRuns[run.making] = {
          runAt: run.runAt,
          startedAt: now,
          unanswered: run.unanswered,
        }
      }
      const next = withRecord(conversation, {
        ...before,
        attempts: recordScheduleAdmission(admission, now),
        admittedAt: now,
        runs: recordedRuns,
        at: now,
      })
      write(next)
      kept = next
      return before
    },
    async releaseStart(conversation, before, now) {
      const next = withRecord(conversation, { ...before, at: now })
      write(next)
      kept = next
    },
    async forgetConversations(conversations) {
      const entries = Object.entries(current().conversations)
      const left = entries.filter(([id]) => !conversations.includes(id))
      if (left.length === entries.length) return
      kept = { conversations: Object.fromEntries(left) }
      write(kept)
    },
  }
}

export function scheduleAttemptsInMemory(): AttemptsKept {
  let stored = NO_ATTEMPTS_KEPT
  return createScheduleAttemptsOwner(
    () => stored,
    (next) => {
      stored = next
    },
  )
}
