import {
  eligibilityBounds,
  nextCronOccurrence,
  readCalendarMinute,
  type CalendarSource,
  type JobWakeResult,
  type ScheduleWakeResult,
  type WakeJob,
} from './schedule-wake'
import {
  type Call,
  instant,
  lineageKey,
  MINUTE,
  type ReceiptGeneration,
  type ReceiptPlacement,
  type Result,
  type ScheduleEvidenceLedger,
  type ScheduleObservation,
  type ScheduleScope,
  type SchedulingInput,
  scopeKey,
  stable,
} from './schedule-ledger'
import { receiptGenerations } from './schedule-placement'
export {
  type CalendarStamp,
  confirmSchedulePersistence,
  emptyScheduleEvidence,
  type ReceiptGeneration,
  recordScheduleObservation,
  type ScheduleEvidenceLedger,
  type ScheduleObservation,
  type ScheduleScope,
  type SchedulingInput,
  validateScheduleObservation,
} from './schedule-ledger'
export { receiptGenerations, recordReceiptPlacements } from './schedule-placement'

const LIFETIME = 7 * 24 * 60 * MINUTE

export type ScheduleNotice = {
  id: string
  generation: string
  reason:
    | 'offline-time-passed'
    | 'recurring-offline-interval'
    | 'not-present'
    | 'expired-on-resume'
    | 'compaction-confirmed'
  dueAt: number | null
  message: string
}
export type NoticeDeliveryState = {
  acceptedIds: readonly string[]
  mailbox: readonly ScheduleNotice[]
}
type NominalDisplay = {
  label: 'scheduled' | 'due-unconfirmed' | 'time-unknown' | 'not-present'
  time: string | null
  detail: string
  nominalAt: number | null
  provenance: ReceiptPlacement['provenance'] | 'derived-progress'
}
function showNominalTime(
  at: number | undefined,
  provenance: NominalDisplay['provenance'],
  calendar: CalendarSource,
  label: NominalDisplay['label'],
): NominalDisplay {
  const fields = at === undefined ? null : readCalendarMinute(at, calendar)
  if (!fields)
    return {
      label: label === 'not-present' ? label : 'time-unknown',
      time: null,
      detail: 'Scheduled time unknown',
      nominalAt: at ?? null,
      provenance,
    }
  const pad = (value: number) => String(value).padStart(2, '0')
  const wall = `${pad(fields.hour)}:${pad(fields.minute)}`
  let time: string
  try {
    time = calendar.format?.(at!) ?? wall
    if (typeof time !== 'string' || time.length === 0) throw new Error('invalid calendar format')
  } catch {
    return {
      label: 'time-unknown',
      time: null,
      detail: 'Calendar formatting unavailable',
      nominalAt: at!,
      provenance,
    }
  }
  return {
    label,
    time,
    nominalAt: at!,
    provenance,
    detail: `${fields.year}-${pad(fields.month)}-${pad(fields.day)} ${wall}; epoch ${at}; ${provenance}; calendar ${calendar.identity}@${calendar.version}`,
  }
}
type EvidenceJobState = {
  generation: ReceiptGeneration
  placement?: ReceiptPlacement
  pendingNominalAt?: number
  nextNominalAt?: number
  age: 'young' | 'uncertain' | 'expired'
  display: NominalDisplay
  result: JobWakeResult
  actualFireAt?: number
  dueConfirmed: boolean
}
export type ReceiptSchedulePlan = {
  wake: ScheduleWakeResult
  states: readonly EvidenceJobState[]
  notices: readonly ScheduleNotice[]
  unresolvedReceipts: readonly { eventId: string; reason: 'incomplete-creation-receipt' }[]
  currentListing: {
    revision: number
    publishable: boolean
    count: number
    dropped: number
    jobs: readonly {
      job: WakeJob
      cancellation: ReceiptGeneration['cancellation']
      cancellationLabel: string | null
    }[]
  }
  diagnosticRecheck: {
    at: number
    meaning: 'observation-recheck'
    reason: 'schedule-or-notice-evidence-pending'
    evidenceClass: 'conservative-estimate'
    destructive: false
  } | null
}

export function planReceiptSchedule(
  ledger: ScheduleEvidenceLedger,
  scope: ScheduleScope,
  options: {
    now: number
    wakeLeadMs: number
    calendar: CalendarSource
    clockEra: string
    clockContinuous: boolean
    noticeDelivery: NoticeDeliveryState
    budget?: number
  },
): ReceiptSchedulePlan {
  const generations = receiptGenerations(ledger, scope)
  let remaining = Number.isFinite(options.budget ?? 20_000)
    ? Math.floor(Math.max(0, Math.min(20_000, options.budget ?? 20_000)))
    : 0
  const perSearch = Math.floor(remaining / Math.max(1, generations.length * 3))
  const find = (schedule: string, after: number) => {
    const result = nextCronOccurrence(schedule, {
      after,
      inclusive: false,
      calendar: options.calendar,
      budget: Math.min(perSearch, remaining),
    })
    remaining -= result.work
    return result
  }
  const persisted = ledger.revision === ledger.persistedRevision
  const states: EvidenceJobState[] = [],
    notices: ScheduleNotice[] = [],
    jobs: WakeJob[] = [],
    plans: ScheduleWakeResult['plans'] = []
  let startAt: number | null = null
  const rows = ledger.observations
    .filter((row) => lineageKey(row.scope) === lineageKey(scope))
    .sort((a, b) => a.order - b.order)
  const lastListing = [...rows].reverse().find((r) => r.kind === 'listing')
  const dropped = lastListing?.kind === 'listing' ? lastListing.dropped : 0
  if (dropped > 0) startAt = options.now
  const unresolved = rows.filter(
    (r): r is Result =>
      r.kind === 'result' &&
      r.action === 'create' &&
      r.outcome === 'success' &&
      !generations.some(
        (g) =>
          g.creation?.result.toolUseId === r.toolUseId && scopeKey(g.scope) === scopeKey(r.scope),
      ),
  )
  if (unresolved.length > 0) startAt = options.now
  const reconciliations = unresolved.map((row) => ({
    id: stable([scopeKey(row.scope), row.eventId]),
    revision: stable(row),
    startAt: options.now,
  }))
  const addNotice = (
    g: ReceiptGeneration,
    reason: ScheduleNotice['reason'],
    dueAt: number | null,
    message: string,
    material: unknown,
  ) => {
    const id = stable([lineageKey(scope), g.generation, reason, material])
    if (
      !options.noticeDelivery.acceptedIds.includes(id) &&
      !options.noticeDelivery.mailbox.some((n) => n.id === id)
    )
      notices.push({ id, generation: g.generation, reason, dueAt, message })
  }
  for (const g of generations) {
    const placement = [...ledger.placements]
      .reverse()
      .find(
        (p) =>
          p.generation === g.generation &&
          p.evidenceRevision === stable([g.creationWindow, g.explicitNominalAt, g.conflicted]),
      )
    const window = g.creationWindow
    const calendarChanged =
      placement !== undefined &&
      (placement.calendar.identity !== options.calendar.identity ||
        placement.calendar.version !== options.calendar.version)
    if (persisted && calendarChanged && g.presence === 'present' && !g.progress) {
      const id = stable([
        lineageKey(scope),
        g.generation,
        'calendar-context',
        options.calendar.identity,
        options.calendar.version,
      ])
      reconciliations.push({
        id,
        revision: stable([placement.calendar, options.calendar.identity, options.calendar.version]),
        startAt: options.now,
      })
      startAt = options.now
    }
    const continuous = options.clockContinuous && window?.clockEra === options.clockEra
    const age =
      window && continuous
        ? options.now < window.lo + LIFETIME
          ? 'young'
          : options.now > window.hi + LIFETIME
            ? 'expired'
            : 'uncertain'
        : 'uncertain'
    const latestStart = [...rows]
      .reverse()
      .find((r) => r.kind === 'lifecycle' && r.phase === 'started' && r.observedAt <= options.now)
    const expiredOnResume =
      persisted &&
      g.presence === 'present' &&
      g.input.recurring === true &&
      age === 'expired' &&
      latestStart &&
      latestStart.order > (g.creation?.result.order ?? Infinity) &&
      latestStart.clockEra === options.clockEra &&
      latestStart.observedAt > window!.hi + LIFETIME &&
      !(g.lastPresence && g.lastPresence.order > latestStart.order && g.presence === 'present')
    let pending =
      placement?.candidates.length === 1 && placement.provenance !== 'unknown'
        ? placement.candidates[0]
        : undefined
    let gapAt = placement?.gapAt
    let result: JobWakeResult = {
      kind: 'unknown',
      reason: !persisted
        ? 'receipt persistence pending'
        : 'missing or ambiguous original placement',
      startAt: options.now,
    }
    if (persisted && !g.conflicted && g.progress && g.input.schedule) {
      const match = find(g.input.schedule, g.progress.throughNominalAt)
      if (match.kind === 'known') {
        pending = match.nominalAt
        gapAt = match.gapAt
      } else {
        pending = undefined
        result = { ...match, startAt: options.now }
      }
    }
    const candidates = pending === undefined ? (placement?.candidates ?? []) : [pending]
    const envelopes = candidates.map((at, index) => {
      const localMinute = g.progress
        ? readCalendarMinute(at, options.calendar)?.minute
        : calendarChanged
          ? null
          : placement?.localMinutes?.[index]
      return eligibilityBounds(at, g.input.recurring === true, localMinute ?? 0)
    })
    const trustworthyClock =
      options.clockContinuous && g.creation?.result.clockEra === options.clockEra
    if (
      persisted &&
      !g.conflicted &&
      trustworthyClock &&
      candidates.length > 0 &&
      envelopes.every((b) => b !== null)
    ) {
      const earliest = Math.min(...envelopes.map((b) => b!.earliestEligibleAt))
      const wakeAt = Math.max(
        options.now,
        Math.min(earliest, gapAt ?? Infinity) - options.wakeLeadMs,
      )
      if (pending !== undefined)
        result = {
          kind: 'known',
          ...envelopes[0]!,
          startAt: wakeAt,
          ...(gapAt === undefined
            ? {}
            : { reconciliationAt: gapAt, executionUncertainty: 'skipped-local-time' as const }),
        }
      else
        result = {
          kind: 'unknown',
          reason: 'ambiguous creation selection or clock continuity',
          startAt: wakeAt,
        }
    }
    if (!instant(options.now) || !Number.isFinite(options.wakeLeadMs) || options.wakeLeadMs < 0)
      result = { kind: 'unknown', reason: 'invalid planning input', startAt: options.now }
    if (expiredOnResume)
      addNotice(
        g,
        'expired-on-resume',
        pending ?? null,
        'The recorded recurring job is older than its documented lifetime on resume; check whether its work is still needed. Final execution is unconfirmed.',
        window,
      )
    if (persisted && g.presence === 'absent') {
      const compaction = g.restoration?.compactionCause
      const expired = g.restoration?.status === 'expired'
      addNotice(
        g,
        compaction ? 'compaction-confirmed' : expired ? 'expired-on-resume' : 'not-present',
        pending ?? null,
        compaction
          ? 'Independent evidence confirms this recorded job was not restored because of compaction; check whether its work is still needed.'
          : expired
            ? 'Independent evidence reports this recorded recurring job was not restored after expiry; final execution is unconfirmed.'
            : 'This recorded job is no longer present in an authoritative schedule report; its completion or cancellation cause is unconfirmed.',
        ['absence', compaction?.kind ?? null],
      )
    }
    if (
      persisted &&
      g.input.recurring === false &&
      pending !== undefined &&
      pending < options.now &&
      g.presence === 'present' &&
      continuous
    ) {
      const stops = rows.filter(
        (r) =>
          r.kind === 'lifecycle' &&
          r.phase === 'stopped' &&
          r.clockEra === options.clockEra &&
          r.observedAt <= pending,
      )
      const closed = stops.some(
        (stop) =>
          !rows.some(
            (r) =>
              r.kind === 'lifecycle' &&
              r.phase === 'started' &&
              r.order > stop.order &&
              r.clockEra === options.clockEra &&
              r.observedAt <= pending,
          ),
      )
      if (closed)
        addNotice(
          g,
          'offline-time-passed',
          pending,
          'The recorded scheduled time passed while this conversation was closed; check whether the work is still needed. Execution is unconfirmed.',
          [pending, placement?.provenance],
        )
    }
    if (
      persisted &&
      !g.conflicted &&
      continuous &&
      !expiredOnResume &&
      g.presence === 'present' &&
      g.input.recurring === true &&
      g.input.schedule &&
      placement !== undefined &&
      placement.provenance !== 'unknown' &&
      pending !== undefined
    ) {
      let stopped: Extract<ScheduleObservation, { kind: 'lifecycle' }> | undefined
      const intervals: { stoppedAt: number; until: number }[] = []
      for (const row of rows) {
        if (
          row.kind !== 'lifecycle' ||
          row.clockEra !== options.clockEra ||
          row.observedAt > options.now
        )
          continue
        if (row.phase === 'stopped') stopped ??= row
        if (row.phase === 'started' && stopped) {
          intervals.push({ stoppedAt: stopped.observedAt, until: row.observedAt })
          stopped = undefined
        }
      }
      if (stopped) intervals.push({ stoppedAt: stopped.observedAt, until: options.now })
      for (const interval of intervals) {
        const after = Math.max(
          interval.stoppedAt,
          window!.hi,
          g.progress?.throughNominalAt ?? -Infinity,
        )
        let first: number | undefined
        if (pending > after && pending < interval.until) first = pending
        else if (
          placement.calendar.identity === options.calendar.identity &&
          placement.calendar.version === options.calendar.version
        ) {
          const next = find(g.input.schedule, after)
          if (next.kind === 'known' && next.nominalAt < interval.until) first = next.nominalAt
        }
        if (first !== undefined)
          addNotice(
            g,
            'recurring-offline-interval',
            first,
            'One or more recorded recurring occurrences may have been missed while this conversation was stopped; check whether the work is still needed. Eligibility and execution are unconfirmed.',
            [options.clockEra, interval.stoppedAt],
          )
      }
    }
    const removed = persisted && (g.presence !== 'present' || expiredOnResume)
    const label = removed
      ? 'not-present'
      : pending !== undefined && pending <= options.now
        ? 'due-unconfirmed'
        : 'scheduled'
    let nextNominalAt: number | undefined
    if (g.input.recurring === true && g.input.schedule && persisted && g.creation) {
      const next = find(g.input.schedule, options.now)
      if (next.kind === 'known') nextNominalAt = next.nominalAt
    }
    states.push({
      generation: g,
      placement,
      pendingNominalAt: pending,
      nextNominalAt,
      age,
      display: showNominalTime(
        pending,
        g.progress ? 'derived-progress' : (placement?.provenance ?? 'unknown'),
        options.calendar,
        label,
      ),
      result,
      actualFireAt: g.fire?.observedAt,
      dueConfirmed: g.presence === 'fired',
    })
    if (removed) continue
    const job: WakeJob = {
      id: g.jobId,
      schedule: g.input.schedule,
      recurring: g.input.recurring,
      listedSince: g.listedSince,
      evidence: {
        generation: g.generation,
        receiptRevision: stable([g.materialRevision, placement]),
        progressNominalAt: g.progress?.throughNominalAt,
      },
    }
    jobs.push(job)
    plans.push({ job, result })
    startAt = Math.min(startAt ?? Infinity, result.startAt)
  }
  if (notices.length > 0) startAt = options.now
  const wake: ScheduleWakeResult = {
    kept: { jobs, dropped },
    plans,
    missed: [],
    startAt,
    expectBy: null,
    noticeRequests: notices.map((notice) => ({
      id: notice.id,
      revision: notice.id,
      startAt: options.now,
    })),
    reconciliationRequests: reconciliations,
  }
  return {
    wake,
    states,
    notices,
    currentListing: {
      revision: ledger.revision,
      publishable: persisted,
      count: jobs.length,
      dropped,
      jobs: jobs.map((job) => {
        const status = generations.find(
          (g) => g.generation === job.evidence?.generation,
        )!.cancellation
        return {
          job,
          cancellation: status,
          cancellationLabel:
            status === 'unconfirmed'
              ? 'cancellation not confirmed'
              : status === 'failed'
                ? 'cancellation failed'
                : status === 'confirmed'
                  ? 'cancellation confirmed; persistence pending'
                  : null,
        }
      }),
    },
    unresolvedReceipts: unresolved.map((row) => ({
      eventId: row.eventId,
      reason: 'incomplete-creation-receipt',
    })),
    diagnosticRecheck:
      startAt === null
        ? null
        : {
            at: startAt,
            meaning: 'observation-recheck',
            reason: 'schedule-or-notice-evidence-pending',
            evidenceClass: 'conservative-estimate',
            destructive: false,
          },
  }
}

export function dynamicScheduleReceipts(
  ledger: ScheduleEvidenceLedger,
  scope: ScheduleScope,
): {
  generation: string
  input: Extract<SchedulingInput, { kind: 'dynamic' }>
  jobId?: string
  cancelled: boolean
}[] {
  const results = ledger.observations
    .filter(
      (r): r is Result =>
        r.kind === 'result' &&
        lineageKey(r.scope) === lineageKey(scope) &&
        r.outcome === 'success' &&
        r.action === 'wakeup' &&
        r.executedInput?.kind === 'dynamic',
    )
    .sort((a, b) => a.order - b.order)
  const dynamic: ReturnType<typeof dynamicScheduleReceipts> = []
  for (const result of results) {
    const input = result.executedInput as Extract<SchedulingInput, { kind: 'dynamic' }>
    const calls = ledger.observations.filter(
      (c): c is Call =>
        c.kind === 'call' &&
        scopeKey(c.scope) === scopeKey(result.scope) &&
        c.toolUseId === result.toolUseId &&
        c.action === result.action,
    )
    const related = ledger.observations.filter(
      (r): r is Result =>
        r.kind === 'result' &&
        scopeKey(r.scope) === scopeKey(result.scope) &&
        r.toolUseId === result.toolUseId &&
        r.action === result.action,
    )
    const conflict = (r: ScheduleObservation) =>
      ledger.conflicts.includes(stable([scopeKey(r.scope), r.eventId]))
    if (
      calls.length !== 1 ||
      calls[0]!.order >= result.order ||
      conflict(calls[0]!) ||
      related.some(
        (r) => conflict(r) || r.outcome !== 'success' || stable(r.executedInput) !== stable(input),
      )
    )
      continue
    if (input.stop) {
      for (const row of dynamic) if (row.generation === input.targetGeneration) row.cancelled = true
      continue
    }
    const generation = stable([
      lineageKey(scope),
      result.scope.sessionId,
      result.toolUseId,
      calls[0]!.eventId,
    ])
    if (!dynamic.some((row) => row.generation === generation))
      dynamic.push({ generation, input, jobId: result.jobId, cancelled: false })
  }
  return dynamic
}
