type ScheduledConversation = {
  readonly conversation: string
  /** Its agent's name. */
  readonly title: string
  /** The conversation itself, as its header names it: "W2.1 · Weekly report". */
  readonly named: string
}

type ScheduledRecipient =
  { readonly kind: 'person' } | ({ readonly kind: 'conversation' } & ScheduledConversation)

export type ScheduledDeliveryLink =
  | { readonly kind: 'conversation'; readonly conversation: string }
  | { readonly kind: 'work'; readonly conversation: string; readonly piece: string }
  | { readonly kind: 'action'; readonly conversation: string; readonly requestId: string }

export interface ScheduledReminderOccurrence {
  readonly dueAt: number
  readonly deliveredAt: number
  readonly needsToast: boolean
}

export interface ScheduledWorkRow {
  readonly id: string
  readonly kind: 'reminder' | 'work'
  readonly from: ScheduledConversation
  readonly to: ScheduledRecipient
  readonly title: string
  readonly text: string
  readonly nextDueAt: number | null
  readonly dailyAt: string | null
  readonly everyHours: number | null
  readonly reminderOccurrences: readonly ScheduledReminderOccurrence[]
  readonly held: 'stopped' | 'archived' | 'unavailable' | null
  readonly lastDelivery: {
    readonly dueAt: number
    readonly deliveredAt: number
    readonly dismissed: boolean
    readonly needsToast: boolean
    readonly link: ScheduledDeliveryLink | null
  } | null
}

export type ScheduleWorkInput = Pick<ScheduledWorkRow, 'kind' | 'title' | 'text'> & {
  readonly to: string
  readonly at: number | null
  readonly dailyAt: string | null
  readonly everyHours: number | null
}

export type ScheduleWorkResult = { id: string; dueAt: number } | { reason: string }

/** One due time of a reminder for the person that nobody has dismissed; `id` names that one time. */
export interface DueReminder {
  readonly id: string
  readonly title: string
  readonly text: string
  readonly dueAt: number
}

/** What an agent's cancel did: stopped the coming ones (due ones may stand), took one due time back. */
export type ScheduleCancelled =
  | { readonly outcome: 'cancelled'; readonly stillDue: number }
  | { readonly outcome: 'taken-back' }
  | { readonly outcome: 'already-dismissed' }
  | { readonly outcome: 'none' }

/** The schedules one agent conversation made; it sees and cancels only those. */
export interface AgentSchedules {
  create(input: ScheduleWorkInput): ScheduleWorkResult
  list(): readonly ScheduledWorkRow[]
  /** Its reminders for the person that came due and stand until the person dismisses them. */
  due(): readonly DueReminder[]
  cancel(id: string, reason?: string): ScheduleCancelled
}

interface ScheduledWorkId {
  readonly id: string
}

/** A person's cancellation, with why when they said. */
export interface ScheduledWorkCancellation extends ScheduledWorkId {
  readonly reason?: string
}

export interface ScheduledOccurrence extends ScheduledWorkId {
  readonly dueAt: number
}

export interface ScheduledWorkClient {
  readScheduledWork(): Promise<readonly ScheduledWorkRow[]>
  cancelScheduledWork(input: ScheduledWorkCancellation): Promise<boolean>
  dismissScheduledReminder(input: ScheduledOccurrence): Promise<boolean>
  claimScheduledReminderToast(input: ScheduledOccurrence): Promise<boolean>
  onScheduledWorkChanged(listener: () => void): () => void
}
