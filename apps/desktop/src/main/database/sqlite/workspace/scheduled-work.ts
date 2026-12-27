import type {
  ScheduledDeliveryLink,
  ScheduledOccurrence,
  ScheduledReminderOccurrence,
  ScheduledWorkRow,
} from '../../../../shared/scheduled-work-contract'
import type { AppDatabase } from '../../../db/connection'

export interface NewScheduledWork {
  readonly id: string
  readonly kind: ScheduledWorkRow['kind']
  readonly sender: string
  readonly recipient: string | null
  readonly parent: string | null
  readonly title: string
  readonly text: string
  readonly nextDueAt: number
  readonly dailyAt: string | null
  readonly everyHours: number | null
}

export interface StoredScheduledWork extends Omit<NewScheduledWork, 'nextDueAt'> {
  readonly nextDueAt: number | null
  readonly lastDelivery: ScheduledWorkRow['lastDelivery']
  readonly wakeMessageId: string | null
  readonly reminderOccurrences: readonly ScheduledReminderOccurrence[]
}

type StoredRow = Omit<StoredScheduledWork, 'lastDelivery' | 'reminderOccurrences'> & {
  readonly lastDueAt: number | null
  readonly deliveredAt: number | null
  readonly deliveryLink: string | null
  readonly reminderOccurrences: string
}

const READ = `SELECT id, kind, sender, recipient, parent, title, body AS text,
  next_due_at AS nextDueAt, daily_at AS dailyAt, every_hours AS everyHours, last_due_at AS lastDueAt,
  delivered_at AS deliveredAt, delivery_link AS deliveryLink, wake_message_id AS wakeMessageId,
  reminder_occurrences AS reminderOccurrences FROM scheduled_work`

function toWork(row: StoredRow): StoredScheduledWork {
  const { lastDueAt, deliveredAt, deliveryLink, reminderOccurrences, ...work } = row
  const reminders = JSON.parse(reminderOccurrences) as ScheduledReminderOccurrence[]
  const latest = reminders.at(-1)
  return {
    ...work,
    reminderOccurrences: reminders,
    lastDelivery:
      lastDueAt === null || deliveredAt === null
        ? null
        : {
            dueAt: lastDueAt,
            deliveredAt,
            dismissed:
              row.kind === 'reminder' && row.recipient === null && latest?.dueAt !== lastDueAt,
            needsToast: latest?.dueAt === lastDueAt && latest.needsToast,
            link:
              deliveryLink === null ? null : (JSON.parse(deliveryLink) as ScheduledDeliveryLink),
          },
  }
}

export function scheduledWorkIn(db: AppDatabase) {
  const insert = db.prepare(`INSERT INTO scheduled_work
    (id, kind, sender, recipient, parent, title, body, next_due_at, daily_at, every_hours, hourly_due_at)
    VALUES (@id, @kind, @sender, @recipient, @parent, @title, @text, @nextDueAt, @dailyAt, @everyHours, CASE WHEN @everyHours IS NOT NULL THEN @nextDueAt END)`)
  const all = db.prepare(`${READ} WHERE next_due_at IS NOT NULL OR delivered_at IS NOT NULL
    ORDER BY coalesce(next_due_at, delivered_at), id`)
  const byId = db.prepare(`${READ} WHERE id = ?`)
  const forConversation = db.prepare(`${READ}
    WHERE next_due_at IS NOT NULL AND (sender = ? OR recipient = ?)
    ORDER BY next_due_at, id`)
  const dueForThePerson = db.prepare(`${READ}
    WHERE sender = ? AND kind = 'reminder' AND recipient IS NULL AND reminder_occurrences <> '[]'
    ORDER BY id`)
  const due = db.prepare(`${READ} WHERE next_due_at <= ? ORDER BY next_due_at, id`)
  const next = db.prepare(`SELECT min(next_due_at) AS at FROM scheduled_work WHERE next_due_at > ?`)
  const wake = db.prepare(`${READ} WHERE wake_message_id IS NOT NULL ORDER BY last_due_at, id`)
  const pending = db.prepare(`SELECT 1 FROM scheduled_work WHERE id = @id AND next_due_at = @dueAt`)
  const delivered = db.prepare(`UPDATE scheduled_work SET
      next_due_at = @next, hourly_due_at = CASE WHEN every_hours IS NOT NULL THEN @next END, last_due_at = @dueAt, delivered_at = @at, delivery_link = @link,
      wake_message_id = @messageId,
      reminder_occurrences = CASE WHEN @toast = 1 THEN json_insert(
        reminder_occurrences, '$[#]', json_object('dueAt', @dueAt, 'deliveredAt', @at, 'needsToast', json('true'))
      ) ELSE reminder_occurrences END
    WHERE id = @id AND next_due_at = @dueAt`)
  const cancel = db.prepare(`UPDATE scheduled_work SET next_due_at = NULL, hourly_due_at = NULL
    WHERE id = ? AND next_due_at IS NOT NULL`)
  const interruptedHourly = db.prepare(`SELECT id, every_hours AS hours, hourly_due_at AS dueAt,
    delivered_at AS deliveredAt
    FROM scheduled_work WHERE next_due_at IS NULL AND every_hours IS NOT NULL
      AND last_due_at = hourly_due_at`)
  const resumeHourly =
    db.prepare(`UPDATE scheduled_work SET next_due_at = @next, hourly_due_at = @next
    WHERE id = @id AND next_due_at IS NULL AND last_due_at = @dueAt AND hourly_due_at = @dueAt`)
  const reminder = db.prepare(`SELECT reminder_occurrences AS occurrences FROM scheduled_work
    WHERE id = ? AND recipient IS NULL AND kind = 'reminder'`)
  const replaceReminders = db.prepare(
    `UPDATE scheduled_work SET reminder_occurrences = ? WHERE id = ?`,
  )
  const changeReminder = db.transaction((occurrence: ScheduledOccurrence, claim: boolean) => {
    const row = reminder.get(occurrence.id) as { occurrences: string } | undefined
    if (row === undefined) return false
    const reminders = JSON.parse(row.occurrences) as ScheduledReminderOccurrence[]
    const index = reminders.findIndex((one) => one.dueAt === occurrence.dueAt)
    if (index < 0) return false
    if (claim) {
      const found = reminders[index]!
      if (!found.needsToast) return false
      reminders[index] = { ...found, needsToast: false }
    } else {
      reminders.splice(index, 1)
    }
    replaceReminders.run(JSON.stringify(reminders), occurrence.id)
    return true
  })
  const clearWake = db.prepare(`UPDATE scheduled_work SET wake_message_id = NULL
    WHERE id = ? AND wake_message_id = ?`)

  return {
    add: (work: NewScheduledWork): void => {
      insert.run(work)
    },
    list: () => (all.all() as StoredRow[]).map(toWork),
    find: (id: string) => {
      const row = byId.get(id) as StoredRow | undefined
      return row === undefined ? undefined : toWork(row)
    },
    hourlyToResume: () =>
      interruptedHourly.all() as {
        id: string
        hours: number
        dueAt: number
        deliveredAt: number
      }[],
    resumeHourly: (id: string, dueAt: number, next: number): void => {
      resumeHourly.run({ id, dueAt, next })
    },
    upcoming: (conversation: string) =>
      (forConversation.all(conversation, conversation) as StoredRow[]).map(toWork),
    standingForThePerson: (conversation: string) =>
      (dueForThePerson.all(conversation) as StoredRow[]).map(toWork),
    due: (now: number) => (due.all(now) as StoredRow[]).map(toWork),
    nextAfter: (now: number) => (next.get(now) as { at: number | null }).at,
    needingWake: () => (wake.all() as StoredRow[]).map(toWork),
    stillDue: (occurrence: ScheduledOccurrence) => pending.get(occurrence) !== undefined,
    markDelivered(
      occurrence: ScheduledOccurrence,
      at: number,
      nextDueAt: number | null,
      link: ScheduledDeliveryLink | null,
      messageId: string | null,
      needsToast: boolean,
    ): void {
      const row = delivered.run({
        ...occurrence,
        at,
        next: nextDueAt,
        messageId,
        link: link === null ? null : JSON.stringify(link),
        toast: Number(needsToast),
      })
      if (row.changes !== 1) throw new Error('Scheduled work changed before delivery.')
    },
    cancel: (id: string) => cancel.run(id).changes === 1,
    dismiss: (occurrence: ScheduledOccurrence) => changeReminder.immediate(occurrence, false),
    claimToast: (occurrence: ScheduledOccurrence) => changeReminder.immediate(occurrence, true),
    clearWake: (id: string, messageId: string) => {
      clearWake.run(id, messageId)
    },
  }
}

export type ScheduledWorkStore = ReturnType<typeof scheduledWorkIn>
