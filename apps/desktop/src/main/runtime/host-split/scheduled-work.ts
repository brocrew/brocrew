import { randomUUID } from 'node:crypto'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type {
  AgentSchedules,
  DueReminder,
  ScheduleCancelled,
  ScheduledDeliveryLink,
  ScheduledOccurrence,
  ScheduleWorkInput,
  ScheduleWorkResult,
  ScheduledWorkRow,
} from '../../../shared/scheduled-work-contract'
import type { AppNotice } from '../../../shared/app-notice'
import type { SessionStore, StoredScheduledWork } from '../../db/session-store'
import {
  dueReminderId,
  dueReminderOf,
  scheduledRepeatWords,
} from '../../../shared/scheduled-work-words'
import type { CalendarSource } from '../../../shared/schedule-wake'
import { newAskedQuestionId, newWorkId } from '../../ids'
import { agentCallerId } from '../conversation-caller'
import type { FactsAQueueCarries, ThePieceWrittenDown } from '../message-records'
import { nextDailyTime, nextHourlyTime } from '../scheduled-work-time'
import { unavailableOn } from '../session-unavailable'
import type { TranscriptEvent } from '../../../shared/conversation-events'
import { reasonOf } from './deliveries'
import { anAgents, putTogether } from '../agents-words'
import type { GivenWork } from './given-work'
import type { PieceEndings } from './piece-endings'
import type { LedgerWrites } from './ledger-writes'
import type { QueuedDeliveries } from './queued-deliveries'

type Store = Pick<
  SessionStore,
  | 'atomically'
  | 'ensurePersonalRoot'
  | 'messagesWaitingIn'
  | 'numberUnder'
  | 'recordedOne'
  | 'rootOf'
  | 'scheduledWork'
  | 'workById'
>

interface ScheduleHost {
  now(): number
  calendar(): CalendarSource
  closed(): boolean
  resolve(name: string): string | null
  currentConversation(id: string): string
  name(id: string): string
  named(id: string): string
  conversationLine(id: string): string
  held(id: string): ScheduledWorkRow['held']
  canWrite(id: string): boolean
  changed(): void
  workChanged(): void
  checkSchedule(): void
  ledger(): Pick<LedgerWrites, 'appendInTheTransaction' | 'wordsThisAppHolds'>
  tell: PieceEndings['holdANoticeForItsNextInput']
  /** Tells a conversation now, in this app's name: a turn is started or queued for it. */
  tellNow(conversation: string, words: string, facts: FactsAQueueCarries): Promise<unknown>
  isArchived(conversation: string): boolean
  brief: GivenWork['briefForTheNextStart']
  give: QueuedDeliveries['recordTheGive']
  admit(target: string, record: () => void): void | Promise<void>
  wake(
    target: string,
    messages: ReadonlySet<string>,
    onStartFailure: (error: unknown) => void,
  ): Promise<boolean>
}

export class ScheduledWork {
  private readonly admitting = new Set<string>()
  private readonly admittingWakes = new Set<string>()
  private readonly waking = new Set<string>()
  private readonly heldTargets = new Set<string>()
  private recheckQueued = false

  constructor(
    private readonly store: () => Store,
    private readonly host: ScheduleHost,
  ) {}

  create(sender: string, input: ScheduleWorkInput): ScheduleWorkResult {
    const now = this.host.now()
    const nextDueAt =
      input.everyHours !== null
        ? nextHourlyTime(input.everyHours, now)
        : input.dailyAt === null
          ? input.at
          : nextDailyTime(input.dailyAt, now, this.host.calendar())
    if (nextDueAt === null || nextDueAt <= now) {
      return { reason: 'Choose a future time, a daily time, or an hourly interval.' }
    }
    const recipient =
      input.to === 'a-person'
        ? null
        : input.to === 'this-conversation'
          ? sender
          : this.host.resolve(input.to)
    if (recipient === null && input.to !== 'a-person') {
      return { reason: 'Choose a conversation by its label or address, or use a-person.' }
    }
    const store = this.store()
    const id = randomUUID()
    store.atomically(() => {
      const parent =
        input.kind === 'work'
          ? (store.rootOf(sender) ?? store.ensurePersonalRoot(sender, now)).piece
          : null
      store.scheduledWork().add({
        id,
        kind: input.kind,
        sender,
        recipient,
        parent,
        title: input.title,
        text: input.text,
        nextDueAt,
        dailyAt: input.dailyAt,
        everyHours: input.everyHours,
      })
    })
    this.host.changed()
    this.host.checkSchedule()
    return { id, dueAt: nextDueAt }
  }

  of(sender: string): AgentSchedules {
    const mine = () =>
      this.store()
        .scheduledWork()
        .upcoming(sender)
        .filter((row) => row.sender === sender)
    return {
      create: (input) => this.create(sender, input),
      list: () => mine().map((row) => this.display(row)),
      due: () => this.due([sender]),
      cancel: (id, reason) => {
        const dueTime = dueReminderOf(id)
        if (dueTime !== null) return this.takeBack(sender, dueTime)
        const row = mine().find((one) => one.id === id)
        if (row === undefined) return { outcome: 'none' }
        const stillDue = row.reminderOccurrences.length
        return this.cancel(id, sender, reason)
          ? { outcome: 'cancelled', stillDue }
          : { outcome: 'none' }
      },
    }
  }

  /** The reminders for the person that these conversations made, due and not dismissed; newest first. */
  due(senders: readonly string[]): readonly DueReminder[] {
    return senders
      .flatMap((sender) => this.store().scheduledWork().standingForThePerson(sender))
      .flatMap((row) =>
        row.reminderOccurrences.map(({ dueAt }) => ({
          id: dueReminderId(row.id, dueAt),
          title: row.title,
          text: row.text,
          dueAt,
        })),
      )
      .sort((a, b) => b.dueAt - a.dueAt)
  }

  /** What the person's Dismiss does, for the one who made the reminder; nobody is told. */
  private takeBack(sender: string, occurrence: ScheduledOccurrence): ScheduleCancelled {
    const row = this.store().scheduledWork().find(occurrence.id)
    if (row?.sender !== sender || row.kind !== 'reminder' || row.recipient !== null)
      return { outcome: 'none' }
    return this.dismiss(occurrence) ? { outcome: 'taken-back' } : { outcome: 'already-dismissed' }
  }

  list(): readonly ScheduledWorkRow[] {
    return this.store()
      .scheduledWork()
      .list()
      .map((row) => this.display(row))
  }

  upcoming(ids: readonly string[]): readonly ScheduledWorkRow[] {
    const relevant = new Map<string, StoredScheduledWork>()
    for (const id of ids) {
      for (const row of this.store().scheduledWork().upcoming(id)) relevant.set(row.id, row)
    }
    return [...relevant.values()]
      .sort((a, b) => a.nextDueAt! - b.nextDueAt!)
      .map((row) => this.display(row))
  }

  /** `by` is the conversation that cancels its own schedule; `null` is a person. */
  cancel(id: string, by: string | null, reason?: string): boolean {
    const row = this.store().scheduledWork().find(id)
    const changed = this.store().scheduledWork().cancel(id)
    if (changed) {
      this.host.changed()
      this.host.checkSchedule()
      if (row !== undefined) this.tellWhoRelied(row, by, reason)
    }
    return changed
  }

  /** Its maker and the conversation it was for hear of it, but not the one that cancelled it. */
  private tellWhoRelied(row: StoredScheduledWork, by: string | null, reason?: string): void {
    const maker = this.host.currentConversation(row.sender)
    const target = row.recipient === null ? null : this.host.currentConversation(row.recipient)
    const canceller = by === null ? null : this.host.currentConversation(by)
    const who = canceller === null ? 'A person' : this.host.named(canceller)
    const what = `${row.kind === 'work' ? 'scheduled work' : 'reminder'} “${row.title}”`
    const repeats = scheduledRepeatWords(row)
    const often = repeats === undefined ? '' : ` (${repeats})`
    const given = reason?.trim()
    const tell = (conversation: string, words: string, atOnce: boolean): void => {
      const { text, agents } = putTogether([
        `${who} cancelled ${words}${often}. `,
        reasonOf(canceller, conversation, given),
      ])
      const as = <T extends AppNotice>(appNotice: T) => ({ appNotice, agentsWords: agents })
      const withItsNextInput = (): void =>
        void this.host.tell(conversation, text, as('a-schedule-that-was-cancelled'))
      // An archived conversation is not started for it: it reads it if it is ever restored.
      if (!atOnce || !given || this.host.isArchived(conversation)) return withItsNextInput()
      void this.host
        .tellNow(conversation, text, as('a-schedule-cancelled-with-a-reason'))
        .catch((error: unknown) => {
          console.warn(`Could not tell why a schedule was cancelled: ${errorMessage(error)}`)
          withItsNextInput()
        })
    }
    const forAnother = target !== null && target !== maker
    // Made for another, the reason is for that one: its maker reads it with its next input.
    if (maker !== canceller)
      tell(maker, `your ${what}${forAnother ? ` for ${this.host.named(target)}` : ''}`, !forAnother)
    if (forAnother && target !== canceller) {
      const from = maker === canceller ? 'it' : this.host.named(maker)
      tell(target, `the ${what} that ${from} made for you`, true)
    }
    // A person reads there, where it was made, that an agent cancelled what was meant for them.
    if (target === null && canceller !== null)
      tell(maker, `the ${what} meant for the person`, false)
  }

  dismiss(occurrence: ScheduledOccurrence): boolean {
    const changed = this.store().scheduledWork().dismiss(occurrence)
    if (changed) this.host.changed()
    return changed
  }

  claimToast(occurrence: ScheduledOccurrence): boolean {
    return this.store().scheduledWork().claimToast(occurrence)
  }

  recipientMayHaveChanged(id?: string): void {
    if (
      this.recheckQueued ||
      (id === undefined ? this.heldTargets.size === 0 : !this.heldTargets.has(id))
    )
      return
    this.recheckQueued = true
    queueMicrotask(() => {
      this.recheckQueued = false
      this.host.checkSchedule()
    })
  }

  /** Runs on the deadline, at startup, and on the work reconciliation backstop. */
  settle(): number | null {
    if (this.host.closed()) return null
    const store = this.store()
    const now = this.host.now()
    this.heldTargets.clear()
    for (const row of store.scheduledWork().hourlyToResume()) {
      const next = nextHourlyTime(row.hours, row.deliveredAt, row.dueAt)
      if (next !== null) store.scheduledWork().resumeHourly(row.id, row.dueAt, next)
    }
    const byTarget = new Map<string, StoredScheduledWork[]>()
    for (const row of store.scheduledWork().due(now)) {
      if (row.recipient === null) {
        this.deliverSafely(row, now, null)
      } else {
        const target = this.host.currentConversation(row.recipient)
        const rows = byTarget.get(target) ?? []
        rows.push(row)
        byTarget.set(target, rows)
      }
    }
    const waiting = new Set<string>()
    for (const row of store.scheduledWork().needingWake()) {
      const link = row.lastDelivery?.link
      if (link !== null && link !== undefined && link.kind !== 'action') {
        waiting.add(link.conversation)
        if (!byTarget.has(link.conversation)) byTarget.set(link.conversation, [])
      }
    }
    for (const [target, rows] of byTarget) this.admit(target, rows, waiting.has(target))
    return store.scheduledWork().nextAfter(now)
  }

  private admit(target: string, rows: readonly StoredScheduledWork[], hadWake: boolean): void {
    const due = rows.filter((row) => !this.admitting.has(row.id))
    const recoverWake = hadWake && !this.admittingWakes.has(target)
    if (due.length === 0 && !recoverWake) return
    // Join the same recipient arrival chain as an ordinary give. Check again on its far side:
    // earlier arrivals may have stopped or replaced this conversation, or we may have cancelled.
    let delivered = false
    const record = () => {
      if (this.host.closed()) return
      const store = this.store().scheduledWork()
      const now = this.host.now()
      for (const row of due) {
        if (
          row.recipient !== null &&
          row.nextDueAt !== null &&
          this.host.currentConversation(row.recipient) === target &&
          store.stillDue({ id: row.id, dueAt: row.nextDueAt })
        ) {
          const saved = this.deliverSafely(row, now, target)
          delivered = delivered || saved
        }
      }
      if (delivered || recoverWake) this.wakeRecordedItems(target)
    }
    try {
      const admission = this.host.admit(target, record)
      if (admission === undefined) return
      for (const row of due) this.admitting.add(row.id)
      if (recoverWake) this.admittingWakes.add(target)
      void admission
        .catch((error: unknown) => console.warn('Could not admit scheduled work:', error))
        .finally(() => {
          for (const row of due) this.admitting.delete(row.id)
          if (recoverWake) this.admittingWakes.delete(target)
          if (delivered) this.host.checkSchedule()
        })
    } catch (error) {
      console.warn('Could not admit scheduled work:', error)
    }
  }

  private display(row: StoredScheduledWork): ScheduledWorkRow {
    const {
      id,
      kind,
      sender,
      recipient,
      title,
      text,
      nextDueAt,
      dailyAt,
      everyHours,
      lastDelivery,
      reminderOccurrences,
    } = row
    const target = recipient === null ? null : this.host.currentConversation(recipient)
    const conversation = (id: string) => ({
      conversation: id,
      title: this.host.name(id),
      named: this.host.named(id),
    })
    const from = conversation(sender)
    const to =
      target === null
        ? { kind: 'person' as const }
        : { kind: 'conversation' as const, ...conversation(target) }
    const held = row.nextDueAt === null ? null : this.held(row, target)
    return {
      id,
      kind,
      from,
      to,
      title,
      text,
      nextDueAt,
      dailyAt,
      everyHours,
      held,
      lastDelivery,
      reminderOccurrences,
    }
  }

  private held(row: StoredScheduledWork, target: string | null): ScheduledWorkRow['held'] {
    if (row.kind === 'work' && this.store().recordedOne(row.sender) === null) return 'unavailable'
    return target === null ? null : this.host.held(target)
  }

  private deliverSafely(row: StoredScheduledWork, now: number, target: string | null): boolean {
    try {
      return this.deliver(row, now, target)
    } catch (error) {
      console.warn('Could not deliver scheduled work:', error)
      return false
    }
  }

  private deliver(row: StoredScheduledWork, now: number, target: string | null): boolean {
    const dueAt = row.nextDueAt
    if (dueAt === null) return false
    if (this.held(row, target) !== null || (target !== null && !this.host.canWrite(target))) {
      if (target !== null) this.heldTargets.add(target)
      return false
    }
    if (row.kind === 'work' && !this.host.canWrite(row.sender)) {
      this.heldTargets.add(row.sender)
      return false
    }

    const nextDueAt =
      row.everyHours !== null
        ? nextHourlyTime(row.everyHours, now, dueAt)
        : row.dailyAt === null
          ? null
          : nextDailyTime(row.dailyAt, now, this.host.calendar(), dueAt)
    if (row.dailyAt !== null && nextDueAt === null)
      throw new Error('Could not place the next local occurrence.')
    const store = this.store()
    const complete = (link: ScheduledDeliveryLink | null, message: string | null): void => {
      store
        .scheduledWork()
        .markDelivered(
          { id: row.id, dueAt },
          now,
          nextDueAt,
          link,
          message,
          row.kind === 'reminder' && target === null,
        )
    }
    const words = row.title === row.text ? row.title : `${row.title}\n\n${row.text}`
    if (row.kind === 'reminder') {
      if (target === null) store.atomically(() => complete(null, null))
      else {
        const sender =
          store.recordedOne(row.sender) === null
            ? 'a conversation that is no longer available'
            : `${this.host.name(row.sender)} (${this.host.conversationLine(row.sender)})`
        const itsOwn = this.host.currentConversation(row.sender) === target
        const { text, agents } = putTogether(
          [`From ${sender}`, itsOwn ? words : anAgents(words)],
          '\n\n',
        )
        const reminder = this.host
          .ledger()
          .wordsThisAppHolds(
            target,
            text,
            { appNotice: 'a-scheduled-reminder', agentsWords: agents },
            'notice',
          )
        this.write(target, [{ ...reminder.row, forItsNextStart: true }], () =>
          complete({ kind: 'conversation', conversation: target }, reminder.held.id),
        )
      }
    } else {
      const parent = row.parent === null ? null : store.workById(row.parent)
      if (parent === null) return false
      if (target === null) {
        const requestId = newAskedQuestionId()
        this.write(
          row.sender,
          [
            {
              type: 'question_asked',
              requestId,
              piece: parent.piece,
              label: parent.label,
              prompt: words,
              questions: [{ id: 'answer', prompt: words, options: [] }],
              action: { files: [] },
            },
            { type: 'request_routed', requestId, to: 'a-person' },
          ],
          () => complete({ kind: 'action', conversation: row.sender, requestId }, null),
        )
      } else {
        const number = store.numberUnder(parent.piece)
        const giving: ThePieceWrittenDown = {
          piece: newWorkId(),
          parent: parent.piece,
          number,
          label: `${parent.label}.${number}`,
          giver: row.sender,
          title: row.title,
          brief: row.text,
          definitionOfDone: 'Report the result when the work is done.',
          folder: null,
          givenFolder: null,
          inputs: [],
          inputBytes: [],
        }
        const queued = this.host.brief(giving, { ownerId: agentCallerId(row.sender) })
        this.host.give(target, giving, queued.messageId, null, {
          queued,
          recordAlongside: {
            table: 'scheduled_work',
            write: () =>
              complete(
                { kind: 'work', conversation: target, piece: giving.piece },
                queued.messageId,
              ),
          },
        })
      }
    }
    this.host.changed()
    return true
  }

  private write(
    conversation: string,
    events: readonly TranscriptEvent[],
    complete: () => void,
  ): void {
    const publish = this.store().atomically(() => {
      const ledger = this.host.ledger()
      const afterCommit = events.map((event) => ledger.appendInTheTransaction(conversation, event))
      complete()
      return afterCommit
    })
    for (const show of publish) show()
    this.host.workChanged()
  }

  private wakeRecordedItems(target: string): void {
    if (this.waking.has(target)) return
    const store = this.store()
    const rows = store
      .scheduledWork()
      .needingWake()
      .filter((row) => {
        const link = row.lastDelivery?.link
        return link !== undefined && link !== null && link.conversation === target
      })
    if (rows.length === 0) return
    const pending = new Set(store.messagesWaitingIn(target).map((row) => row.messageId))
    const messages = new Set<string>()
    for (const row of rows) {
      const message = row.wakeMessageId
      if (message === null) continue
      if (pending.has(message)) messages.add(message)
      else store.scheduledWork().clearWake(row.id, message)
    }
    if (messages.size === 0) return
    if (this.host.held(target) !== null) {
      this.heldTargets.add(target)
      return
    }
    this.waking.add(target)
    void this.host
      .wake(target, messages, (error) => this.recordFailedWake(target, rows, error))
      .then((started) => {
        if (!started && !this.host.closed() && this.host.held(target) !== null)
          this.heldTargets.add(target)
      })
      .catch((error: unknown) => console.warn('Could not wake scheduled work:', error))
      .finally(() => this.waking.delete(target))
  }

  private recordFailedWake(
    target: string,
    rows: readonly StoredScheduledWork[],
    error: unknown,
  ): void {
    if (this.host.closed() || this.host.held(target) !== null) return
    const store = this.store()
    // Any other failed start says itself why the messages wait.
    const events: TranscriptEvent[] =
      unavailableOn(error) === 'nothing-names-a-model'
        ? [
            {
              type: 'error',
              message: errorMessage(error),
              presentation: {
                message: 'Scheduled delivery queued. Choose a connection and model.',
              },
              fatal: false,
            },
          ]
        : []
    this.write(target, events, () => {
      // The normal queue keeps the delivery. Only the automatic wake is retired.
      for (const row of rows) {
        if (row.wakeMessageId !== null) store.scheduledWork().clearWake(row.id, row.wakeMessageId)
      }
    })
  }
}
