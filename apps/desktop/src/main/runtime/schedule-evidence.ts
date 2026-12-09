import { recordedScheduleReceipt, recordedScheduleReceiptProvider } from '../providers/worker-safe'
import { createHash } from 'node:crypto'
import type { ScheduleReceipt } from '@brobot2/runtime'
import type { ScheduleEvidenceRow } from '../db/session-store'
import { localFields, type LocalZone } from '../../shared/local-time'
import { clockTime } from '../../shared/clock'
import {
  confirmSchedulePersistence,
  emptyScheduleEvidence,
  receiptGenerations,
  recordReceiptPlacements,
  validateScheduleObservation,
  type CalendarStamp,
  type ReceiptGeneration,
  type ReceiptSchedulePlan,
  type ScheduleEvidenceLedger,
  type ScheduleNotice,
  type ScheduleObservation,
  type ScheduleScope,
  type SchedulingInput,
} from '../../shared/schedule-receipts'
import {
  eligibilityBounds,
  nextCronOccurrence,
  type CalendarSource,
} from '../../shared/schedule-wake'

/** The provider every receipt here comes from: only Claude's adapter keeps them. */
const PROVIDER = recordedScheduleReceiptProvider

const ADAPTER_VERSION = 'brobot-schedule-evidence-1'

/** Calendar of a receipt kept without the host's stamp; it matches no host calendar. */
const UNRECORDED = 'unrecorded'

/**
 * Source on this app's own `scheduled_work` rows, which `add` never reads as a
 * provider's level.
 */
export const RECEIPTS_LEVEL_SOURCE = 'app/receipts'

export type { ScheduleEvidenceRow }

export function isScheduleEvidence(type: string, payload: unknown): boolean {
  if (type === 'scheduled_work' || type === 'launched') return true
  if (type !== 'status' || !isFields(payload)) return false
  return payload['state'] === 'ended' || payload['state'] === 'errored'
}

/** The host's calendar as a receipt row is kept, so a later plan can tell if it moved since. */
export interface ReceiptStamp {
  readonly calendar: string
  readonly version: string
}

export type ClockEraAt = (at: number) => string

/**
 * A changed zone gets a new version, so receipts stamped under the old one no
 * longer match.
 */
export function hostCalendar(zone: LocalZone | null): CalendarSource {
  return {
    identity: 'mac-local',
    version:
      zone === null
        ? 'this-app-zone-data'
        : createHash('sha256').update(JSON.stringify(zone)).digest('hex').slice(0, 16),
    monthBase: 0,
    read: (at) => {
      const fields = localFields(at)
      return {
        year: fields.year,
        month: fields.month,
        day: fields.date,
        weekday: fields.day,
        hour: fields.hours,
        minute: fields.minutes,
        second: fields.seconds,
      }
    },
    format: clockTime,
  }
}

export function receiptStamp(calendar: CalendarSource): ReceiptStamp {
  return { calendar: calendar.identity, version: calendar.version }
}

/** Older rows spell this app's own source `this app…`. */
const isTheAppsOwn = (source: string): boolean =>
  source.startsWith('app/') || source.startsWith('this app')

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A life is named by its `launched` row's moment and ordinal, so its name does not
 * depend on how many rows were read before it.
 */
function scheduleScope(conversation: string, life: string, childId?: string): ScheduleScope {
  return {
    conversationId: conversation,
    providerId: PROVIDER,
    lineageId: conversation,
    sessionId: `life-${life}`,
    ...(childId === undefined ? {} : { childId }),
  }
}

/** The life before any `launched` row was read. */
const BEFORE_ANY_LIFE = 'before'

/**
 * Keys what this app did about a job, so a job id reused by a new making starts
 * with nothing done; `theJobOfAMaking` parses this shape.
 */
export function aJobsMaking(generation: ReceiptGeneration): string {
  const made = generation.creation?.result
  const whose = generation.scope.childId ?? null
  return JSON.stringify(
    made === undefined
      ? ['listed', generation.jobId, whose]
      : ['made', generation.jobId, made.toolUseId, made.eventId, whose],
  )
}

/** What a making says of its job: its id, and whether a call that made it was on record. */
export function theJobOfAMaking(
  making: string,
): { readonly job: string; readonly made: boolean } | undefined {
  try {
    const parts: unknown = JSON.parse(making)
    if (!Array.isArray(parts)) return undefined
    const [kind, job] = parts as unknown[]
    if ((kind !== 'made' && kind !== 'listed') || typeof job !== 'string') return undefined
    return { job, made: kind === 'made' }
  } catch {
    return undefined
  }
}

/**
 * The planner's scope for a conversation's whole schedule. ⚑ The planner reads every life of one
 * lineage together, so the life this names is none in particular.
 */
export function aConversationsScope(conversation: string): ScheduleScope {
  return scheduleScope(conversation, BEFORE_ANY_LIFE)
}

/**
 * Built once from the store, then handed each row as it is written, so planning
 * mid-turn needs no ledger read. Observations the planner would refuse are dropped,
 * as are wake-up and listing receipts.
 */
export class ScheduleEvidence {
  private ledger = emptyScheduleEvidence()
  /** A cancellation reserves two slots here, filled when `on` reads its target. */
  private readonly observations: (ScheduleObservation | null)[] = []
  /** The cancellations whose target is read as the evidence is next placed ({@link on}). */
  private waiting: {
    readonly receipt: ScheduleReceipt
    readonly life: string
    readonly eventId: string
    /** Where its call's observation goes; its result's is the next. */
    readonly slot: number
    readonly order: number
  }[] = []
  private placements: ScheduleEvidenceLedger['placements'] = []
  private order = 0
  private life = BEFORE_ANY_LIFE
  private open = false
  private began = 0
  private readonly lives: { readonly began: number; ended: number | null }[] = []
  /** The observations and calendar the evidence was last placed for ({@link on}). */
  private placedFor: string | null = null
  /** What each job was last said to ask, by its id: the provider's own words, for a notice. */
  private readonly asked = new Map<string, { schedule?: string; prompt?: string }>()
  private cut = false
  /**
   * The newest reset of its provider's conversation among the rows taken: the row that marks it,
   * and how many observations had been taken before it.
   */
  private reset: { readonly mark: string; readonly order: number } | undefined
  /**
   * The newest moment its provider's conversation is known to have been reset with no mark of it
   * in the rows ({@link itsProviderWasResetAt}).
   */
  private resetUnmarkedAt: number | undefined
  private aLevelWasRead = false

  constructor(
    private readonly conversation: string,
    private readonly eraAt: ClockEraAt,
  ) {}

  askedBy(id: string): { readonly schedule?: string; readonly prompt?: string } {
    return this.asked.get(id) ?? {}
  }

  /** A life with no end yet counts as running until `now`. */
  wasRunningThrough(from: number, to: number, now: number): boolean {
    return this.lives.some((life) => life.began <= from && to <= (life.ended ?? now))
  }

  itsHistoryIsCut(): void {
    this.cut = true
  }

  /** Whether older scheduling history was left out of what this was built from. */
  get historyIsCut(): boolean {
    return this.cut
  }

  /** Whether a level its provider stated is among the rows taken. */
  get readALevel(): boolean {
    return this.aLevelWasRead
  }

  /** The newest reset of its provider's conversation known here, by its mark or its moment. */
  get itsReset(): string | undefined {
    return this.reset?.mark ?? this.resetUnmarkedAt?.toString()
  }

  /** Called before the reset row is written, so the line holds even if that write fails. */
  itsProviderWasReset(): void {
    this.reset = { mark: 'now', order: this.order }
  }

  /**
   * For a reset not known to be marked in the rows: a job neither made nor listed
   * after `at` is not heard of since.
   */
  itsProviderWasResetAt(at: number): void {
    this.resetUnmarkedAt = Math.max(at, this.resetUnmarkedAt ?? at)
  }

  /**
   * A provider keeps or drops jobs across a reset by its own rules, so a job not
   * made or listed since is unknown until its next level. With no reset, every job
   * counts as heard of.
   */
  heardOfSinceItsReset(generation: ReceiptGeneration): boolean {
    const presence =
      generation.lastPresence?.kind === 'listing' && generation.presence === 'present'
        ? generation.lastPresence
        : undefined
    const made = generation.creation?.result
    if (
      this.reset !== undefined &&
      Math.max(made?.order ?? 0, presence?.order ?? 0) <= this.reset.order
    ) {
      return false
    }
    return (
      this.resetUnmarkedAt === undefined ||
      Math.max(made?.observedAt ?? 0, presence?.observedAt ?? 0) > this.resetUnmarkedAt
    )
  }

  get itsLifeIsOpen(): boolean {
    return this.open
  }

  /**
   * Ends an open life no row ended, at `at` but never before it began. An estimate:
   * the life may have run past `at`.
   */
  itsLifeEndedUnseen(at: number): void {
    if (!this.open) return
    this.open = false
    const endedAt = Math.max(at, this.began)
    const life = this.lives.at(-1)
    if (life !== undefined) life.ended = endedAt
    this.observe({
      kind: 'lifecycle',
      phase: 'stopped',
      eventId: `ended-unseen:life-${this.life}`,
      scope: scheduleScope(this.conversation, this.life),
      observedAt: endedAt,
      clockEra: this.eraAt(endedAt),
    })
  }

  /** Cached until another observation is taken or the calendar changes. */
  on(calendar: CalendarSource): ScheduleEvidenceLedger {
    const placedFor = `${String(this.order)}:${calendar.identity}:${calendar.version}`
    if (this.placedFor === placedFor) return this.ledger
    this.placedFor = placedFor
    this.readWhatItsCancellationsName()
    const observations = this.observations.filter((one) => one !== null)
    const placed = recordReceiptPlacements(
      {
        ...emptyScheduleEvidence(),
        revision: observations.length,
        observations,
        placements: this.placements,
      },
      calendar,
      scheduleScope(this.conversation, this.life),
    )
    this.placements = placed.placements
    this.ledger = confirmSchedulePersistence(placed, {
      revision: placed.revision,
      storageReference: `ledger:${this.conversation}`,
    })
    return this.ledger
  }

  /** One observation, numbered and checked as the planner checks it; `null` when it would refuse it. */
  private taken(observation: Record<string, unknown>, order: number): ScheduleObservation | null {
    const checked = validateScheduleObservation({
      schemaVersion: 1,
      order,
      cliVersion: 'unrecorded',
      adapterVersion: ADAPTER_VERSION,
      ...observation,
    })
    return checked.kind === 'valid' ? checked.observation : null
  }

  private observe(observation: Record<string, unknown>): void {
    this.order += 1
    const taken = this.taken(observation, this.order)
    if (taken !== null) this.observations.push(taken)
  }

  /**
   * **The job each cancellation waiting names** — the newest of its id made before it, else one only
   * listed — read from every job's history at once, and its call and result taken in their places.
   */
  private readWhatItsCancellationsName(): void {
    if (this.waiting.length === 0) return
    const ledger = {
      ...emptyScheduleEvidence(),
      observations: this.observations.filter((one) => one !== null),
      placements: this.placements,
    }
    const histories = new Map<string, ReturnType<typeof receiptGenerations>>()
    for (const { receipt, life, eventId, slot, order } of this.waiting) {
      const scope = scheduleScope(this.conversation, life, receipt.childId)
      const lineage = receipt.childId ?? ''
      const generations = histories.get(lineage) ?? receiptGenerations(ledger, scope)
      histories.set(lineage, generations)
      const jobId = receipt.action === 'cancel' ? receipt.input?.id : undefined
      const ofIt = generations.filter((one) => one.jobId === jobId)
      const named =
        ofIt
          .filter((one) => one.creation !== undefined && one.creation.result.order < order)
          .at(-1) ?? ofIt.find((one) => one.creation === undefined)
      const executed: SchedulingInput | undefined =
        jobId === undefined || named === undefined
          ? undefined
          : { kind: 'cancel', target: { jobId, generation: named.generation } }
      const [call, result] = observationsOfAReceipt(
        receipt,
        this.conversation,
        life,
        eventId,
        this.eraAt,
        executed,
      )
      this.observations[slot] = call === undefined ? null : this.taken(call, order)
      this.observations[slot + 1] = result === undefined ? null : this.taken(result, order + 1)
    }
    this.waiting = []
  }

  /** One more row of the conversation's ledger, in the order it was written. */
  add(row: ScheduleEvidenceRow): void {
    const { conversation, eraAt } = this
    const eventId = `${String(row.at)}:${String(row.ordinal)}`
    const payload = isFields(row.payload) ? row.payload : {}
    if (row.rowType === 'launched') {
      // A life nothing ended had ended by the time the next began: no earlier moment is known here.
      this.itsLifeEndedUnseen(row.at)
      this.life = eventId
      this.open = true
      this.began = row.at
      this.lives.push({ began: row.at, ended: null })
      this.observe({
        kind: 'lifecycle',
        phase: 'started',
        eventId,
        scope: scheduleScope(conversation, this.life),
        observedAt: row.at,
        clockEra: eraAt(row.at),
      })
      return
    }
    if (row.rowType === 'status') {
      if (payload['state'] !== 'ended' && payload['state'] !== 'errored') return
      const life = this.lives.at(-1)
      if (this.open && life !== undefined) life.ended = row.at
      this.open = false
      this.observe({
        kind: 'lifecycle',
        phase: 'stopped',
        eventId,
        scope: scheduleScope(conversation, this.life),
        observedAt: row.at,
        clockEra: eraAt(row.at),
      })
      return
    }
    if (row.rowType !== 'scheduled_work') return
    if (payload['reset'] === true) {
      // A reset mark is no observation; it moves the line `heardOfSinceItsReset` reads.
      this.reset = { mark: eventId, order: this.order }
      return
    }
    const receipt = payload['receipt']
    if (isFields(receipt)) {
      const read = recordedScheduleReceipt(receipt)
      if (read === undefined || read.action === 'wakeup' || read.action === 'list') return
      if (read.action === 'cancel') {
        // ⚑ Its call and result keep their places, and are taken once the job it names is read.
        this.waiting.push({
          receipt: read,
          life: this.life,
          eventId,
          slot: this.observations.length,
          order: this.order + 1,
        })
        this.observations.push(null, null)
        this.order += 2
        return
      }
      for (const observation of observationsOfAReceipt(
        read,
        conversation,
        this.life,
        eventId,
        eraAt,
        executedInputOf(read, conversation),
      )) {
        this.observe(observation)
      }
      return
    }
    const source = payload['source']
    const jobs = payload['jobs']
    if (!Array.isArray(jobs)) return
    // A level this app wrote is derived from the evidence, and is none itself.
    if (typeof source !== 'string' || isTheAppsOwn(source)) return
    this.aLevelWasRead = true
    for (const job of jobs as unknown[]) {
      if (!isFields(job) || typeof job['id'] !== 'string') continue
      this.asked.set(job['id'], {
        ...(typeof job['schedule'] === 'string' ? { schedule: job['schedule'] } : {}),
        ...(typeof job['prompt'] === 'string' ? { prompt: job['prompt'] } : {}),
      })
    }
    const dropped = typeof payload['dropped'] === 'number' ? payload['dropped'] : 0
    const listed = jobs.flatMap((job: unknown) =>
      isFields(job) && typeof job['id'] === 'string' && job['id'] !== ''
        ? [
            {
              jobId: job['id'],
              ...(typeof job['schedule'] === 'string' && job['schedule'] !== ''
                ? { schedule: job['schedule'] }
                : {}),
              ...(typeof job['recurring'] === 'boolean' ? { recurring: job['recurring'] } : {}),
            },
          ]
        : [],
    )
    const unreadable = jobs.length - listed.length
    this.observe({
      kind: 'listing',
      eventId,
      scope: scheduleScope(conversation, this.life),
      observedAt: row.at,
      clockEra: eraAt(row.at),
      complete: dropped + unreadable === 0,
      dropped: dropped + unreadable,
      jobs: listed,
      reference: eventId,
    })
  }
}

/**
 * One receipt as the planner's call and result. ⚑ The call is the hook's `PreToolUse` moment when
 * the receipt kept one, so the pair brackets the call; otherwise it is the result's own moment,
 * which names the call and gives no time.
 */
function observationsOfAReceipt(
  receipt: ScheduleReceipt,
  conversation: string,
  life: string,
  eventId: string,
  eraAt: ClockEraAt,
  executed: SchedulingInput | undefined,
): Record<string, unknown>[] {
  const stamp = receipt.stamp
  const calendar: CalendarStamp = {
    identity: stamp?.calendar ?? UNRECORDED,
    version: stamp?.version ?? UNRECORDED,
  }
  // The bracket holds only when both ends were read in one era.
  const clockEra = eraAt(receipt.answeredAt)
  const calledAt =
    receipt.calledAt !== undefined && eraAt(receipt.calledAt) === clockEra
      ? receipt.calledAt
      : undefined
  const scope = scheduleScope(conversation, life, receipt.childId)
  const answered = receipt.result !== undefined
  const shared = {
    toolUseId: receipt.toolUseId,
    action: receipt.action,
    delivery: 'live',
    calendar,
    scope,
    clockEra,
  }
  return [
    {
      ...shared,
      kind: 'call',
      eventId: `${eventId}:call`,
      boundary: calledAt === undefined ? 'stream' : 'pre',
      observedAt: calledAt ?? receipt.answeredAt,
      ...(executed === undefined ? {} : { input: executed }),
    },
    {
      ...shared,
      kind: 'result',
      eventId: `${eventId}:result`,
      boundary: 'post',
      observedAt: receipt.answeredAt,
      outcome: answered ? 'success' : 'unknown',
      ...(executed === undefined ? {} : { executedInput: executed }),
      ...(receipt.action === 'create' && receipt.result !== undefined
        ? { jobId: receipt.result.id }
        : {}),
      // ⚑ A cancellation is confirmed only when its result names the job it asked for: said
      // outright, so an answer that names another confirms none.
      ...(receipt.action === 'cancel' &&
      receipt.result !== undefined &&
      executed?.kind === 'cancel' &&
      'target' in executed
        ? {
            confirmedTargets: receipt.result.id === executed.target.jobId ? [executed.target] : [],
          }
        : {}),
    },
  ]
}

/** A cancellation's is built later, once the job it names is read. */
function executedInputOf(
  receipt: ScheduleReceipt,
  conversation: string,
): SchedulingInput | undefined {
  switch (receipt.action) {
    case 'create': {
      const schedule = receipt.input?.cron
      const recurring = receipt.result?.recurring ?? receipt.input?.recurring
      if (schedule === undefined) return undefined
      return { kind: 'cron', schedule, ...(recurring === undefined ? {} : { recurring }) }
    }
    case 'cancel':
      return undefined
    case 'list':
      return { kind: 'listing', metadataRef: `${conversation}:${receipt.toolUseId}` }
    case 'wakeup': {
      const input = receipt.input
      if (input === undefined) return undefined
      return {
        kind: 'dynamic',
        ...(input.delaySeconds === undefined ? {} : { delay: `${String(input.delaySeconds)}s` }),
        ...(input.stop === undefined ? {} : { stop: input.stop }),
      }
    }
  }
}

/**
 * A `not-present` notice is settled, not told, when the life that dropped the job
 * had made or listed it, its minute fell in that life, it was already told, or it
 * is old news (`itIsOldNews`). Other notices are told.
 */
export function noticesWorthTelling(
  ledger: ScheduleEvidenceLedger,
  plan: ReceiptSchedulePlan,
  /** The jobs, each by its making ({@link aJobsMaking}), it has already been told something of. */
  toldOf: ReadonlySet<string>,
  calendar: CalendarSource,
  now: number,
): { readonly tell: readonly ScheduleNotice[]; readonly settle: readonly ScheduleNotice[] } {
  const tell: ScheduleNotice[] = []
  const settle: ScheduleNotice[] = []
  for (const notice of plan.notices) {
    const state = plan.states.find((one) => one.generation.generation === notice.generation)
    const absence = state?.generation.lastPresence
    if (notice.reason !== 'not-present' || state === undefined || absence === undefined) {
      tell.push(notice)
      continue
    }
    const life = absence.scope.sessionId
    const { generation } = state
    const sawItThere =
      generation.creation?.result.scope.sessionId === life ||
      ledger.observations.some(
        (row) =>
          row.kind === 'listing' &&
          row.scope.sessionId === life &&
          row.order < absence.order &&
          row.jobs.some((job) => job.jobId === generation.jobId),
      )
    const began = ledger.observations.find(
      (row) => row.kind === 'lifecycle' && row.phase === 'started' && row.scope.sessionId === life,
    )
    const pending = state.pendingNominalAt ?? firstTimeAfterItWasListed(state, calendar)
    const cameDueThere =
      pending !== undefined &&
      began !== undefined &&
      began.observedAt <= pending &&
      pending <= absence.observedAt
    if (sawItThere || cameDueThere || toldOf.has(aJobsMaking(generation))) settle.push(notice)
    else if (itIsOldNews(ledger, generation, absence, pending, now)) settle.push(notice)
    else tell.push(notice)
  }
  return { tell, settle }
}

const AN_ABSENCE_IS_OLD_AFTER_MS = 24 * 60 * 60_000

/**
 * Old news: the earliest complete listing to leave it out since it was last made
 * or listed is over a day old and two starts have followed. Never for a one-shot
 * already due by then.
 */
function itIsOldNews(
  ledger: ScheduleEvidenceLedger,
  generation: ReceiptGeneration,
  absence: ScheduleObservation,
  /** The one-shot's minute, where one is known or estimated. */
  minute: number | undefined,
  now: number,
): boolean {
  let lastListed = generation.creation?.result.order ?? -1
  for (const row of ledger.observations) {
    if (
      row.kind === 'listing' &&
      row.order > lastListed &&
      row.order < absence.order &&
      row.jobs.some((job) => job.jobId === generation.jobId)
    )
      lastListed = row.order
  }
  let left = absence
  for (const row of ledger.observations) {
    if (row.kind === 'listing' && row.complete && row.order > lastListed && row.order < left.order)
      left = row
  }
  if (minute !== undefined && generation.input.recurring === false && minute <= left.observedAt)
    return false
  if (now - left.observedAt <= AN_ABSENCE_IS_OLD_AFTER_MS) return false
  const startedSince = ledger.observations.filter(
    (row) => row.kind === 'lifecycle' && row.phase === 'started' && row.order > left.order,
  )
  return startedSince.length >= 2
}

/** Estimates a one-shot's minute as its first cron time after it was first listed. */
function firstTimeAfterItWasListed(
  state: ReceiptSchedulePlan['states'][number],
  calendar: CalendarSource,
): number | undefined {
  const { input, listedSince } = state.generation
  if (input.recurring !== false || input.schedule === undefined || listedSince === undefined) {
    return undefined
  }
  const first = nextCronOccurrence(input.schedule, {
    after: listedSince,
    inclusive: false,
    zone: 'UTC',
    calendar,
  })
  return first.kind === 'known' ? first.nominalAt : undefined
}

/**
 * Until when a started life holds its plan's jobs while its provider states no
 * level: each job's latest eligible time plus `leadMs`, or `now + briefMs` for a
 * one-shot already due. `null` when a job cannot be placed or the listing dropped some.
 */
export function heldUntil(
  plan: ReceiptSchedulePlan,
  calendar: CalendarSource,
  now: number,
  leadMs: number,
  /** How long a one-shot already past its minute is held. */
  briefMs: number,
): number | null {
  if (plan.currentListing.dropped > 0) return null
  let until = now
  for (const { job } of plan.currentListing.jobs) {
    const state = plan.states.find((one) => one.generation.generation === job.evidence?.generation)
    if (job.schedule === undefined || job.recurring === undefined || state === undefined) {
      return null
    }
    let nominalAt: number | undefined
    if (job.recurring) {
      nominalAt = state.nextNominalAt
    } else {
      nominalAt = state.pendingNominalAt ?? firstTimeAfterItWasListed(state, calendar)
      if (nominalAt === undefined) return null
      // Its minute has passed: its provider runs it, or drops it, as it begins.
      if (nominalAt <= now) {
        until = Math.max(until, now + briefMs)
        continue
      }
    }
    if (nominalAt === undefined) {
      const next = nextCronOccurrence(job.schedule, {
        after: now,
        inclusive: false,
        zone: 'UTC',
        calendar,
      })
      if (next.kind !== 'known') return null
      nominalAt = next.nominalAt
    }
    const minute = calendar.read(nominalAt)?.minute ?? 0
    const bounds = eligibilityBounds(nominalAt, job.recurring, minute)
    if (bounds === null) return null
    until = Math.max(until, bounds.latestEligibleAt + leadMs)
  }
  return until
}
