/**
 * Receipt generations and where each one falls: the creation window, cancellations, and the
 * placement derived on the calendar. Split out of schedule-receipts.ts as a pure move.
 */
import {
  eligibilityBounds,
  nextCronOccurrence,
  readCalendarMinute,
  type CalendarSource,
} from './schedule-wake'
import {
  type Call,
  cancellationTargets,
  type CreationWindow,
  type JobTarget,
  lineageKey,
  MINUTE,
  type ReceiptGeneration,
  type ReceiptPlacement,
  type Result,
  type ScheduleEvidenceLedger,
  type ScheduleObservation,
  type ScheduleScope,
  scopeKey,
  stable,
} from './schedule-ledger'

function windowOf(call: Call, result: Result): CreationWindow | undefined {
  if (result.timing?.createdAt !== undefined)
    return {
      lo: result.timing.createdAt,
      hi: result.timing.createdAt,
      provenance: 'provider-time',
      clockEra: result.clockEra,
    }
  if (
    call.boundary !== 'pre' ||
    result.boundary !== 'post' ||
    call.delivery !== 'live' ||
    result.delivery !== 'live' ||
    call.clockEra !== result.clockEra ||
    call.order >= result.order ||
    call.observedAt > result.observedAt ||
    stable(call.calendar) !== stable(result.calendar)
  )
    return undefined
  return {
    lo: call.observedAt,
    hi: result.observedAt,
    provenance: 'pre/post-execution-bracket',
    clockEra: call.clockEra,
  }
}
const generationId = (call: Call, jobId: string) =>
  stable([lineageKey(call.scope), jobId, call.scope.sessionId, call.toolUseId, call.eventId])
function matchesTarget(generation: ReceiptGeneration, event: { target: JobTarget }) {
  return (
    event.target.generation === generation.generation && event.target.jobId === generation.jobId
  )
}

function cancellationOperations(
  rows: readonly ScheduleObservation[],
  isConflicted: (row: ScheduleObservation) => boolean,
) {
  const grouped = new Map<string, { calls: Call[]; results: Result[] }>()
  for (const row of rows) {
    if ((row.kind !== 'call' && row.kind !== 'result') || row.action !== 'cancel') continue
    const key = stable([scopeKey(row.scope), row.toolUseId])
    const group: { calls: Call[]; results: Result[] } = grouped.get(key) ?? {
      calls: [],
      results: [],
    }
    if (row.kind === 'call') group.calls.push(row)
    else group.results.push(row)
    grouped.set(key, group)
  }
  return [...grouped.values()]
    .map(({ calls, results }) => {
      const result = results[0]
      const actual = cancellationTargets(result?.executedInput)
      const consistent =
        new Set(results.map((row) => stable([row.outcome, row.executedInput, row.jobId]))).size ===
        1
      const paired =
        calls.length === 1 &&
        result !== undefined &&
        result.executedInput?.kind === 'cancel' &&
        !isConflicted(calls[0]!) &&
        results.every(
          (row) =>
            !isConflicted(row) &&
            calls[0]!.order < row.order &&
            (row.jobId === undefined || actual.some((item) => item.jobId === row.jobId)),
        ) &&
        consistent
      const requested = paired
        ? actual
        : [
            ...calls.flatMap((row) => cancellationTargets(row.input)),
            ...results.flatMap((row) => cancellationTargets(row.executedInput)),
          ]
      const confirmed =
        paired && result!.outcome === 'success'
          ? results.flatMap((row) => row.confirmedTargets ?? (actual.length === 1 ? actual : []))
          : []
      return {
        requested,
        confirmed,
        failed: paired && result!.outcome === 'failed',
        order: [...calls, ...results].reduce((order, row) => Math.max(order, row.order), 0),
      }
    })
    .sort((a, b) => a.order - b.order)
}

export function receiptGenerations(
  ledger: ScheduleEvidenceLedger,
  scope: ScheduleScope,
): ReceiptGeneration[] {
  const rows = ledger.observations
    .filter((row) => lineageKey(row.scope) === lineageKey(scope))
    .sort((a, b) => a.order - b.order || a.eventId.localeCompare(b.eventId))
  const conflicts = new Set(ledger.conflicts)
  const conflicted = (row: ScheduleObservation) =>
    conflicts.has(stable([scopeKey(row.scope), row.eventId]))
  const generations: ReceiptGeneration[] = []
  for (const row of rows) {
    if (
      row.kind !== 'result' ||
      row.outcome !== 'success' ||
      row.action !== 'create' ||
      row.executedInput?.kind !== 'cron' ||
      row.executedInput.schedule === undefined ||
      row.executedInput.recurring === undefined ||
      row.jobId === undefined
    )
      continue
    const calls = rows.filter(
      (c): c is Call =>
        c.kind === 'call' &&
        scopeKey(c.scope) === scopeKey(row.scope) &&
        c.toolUseId === row.toolUseId &&
        c.action === row.action,
    )
    if (calls.length !== 1) continue
    const call = calls[0]!
    if (call.order >= row.order) continue
    const id = generationId(call, row.jobId)
    const otherResults = rows.filter(
      (r): r is Result =>
        r.kind === 'result' &&
        scopeKey(r.scope) === scopeKey(row.scope) &&
        r.toolUseId === row.toolUseId &&
        r.action === row.action,
    )
    const material = (r: Result) =>
      stable([
        r.outcome,
        r.executedInput,
        r.jobId,
        r.timing,
        r.observedAt,
        r.clockEra,
        r.calendar,
        r.boundary,
        r.delivery,
      ])
    const conflict =
      conflicted(call) ||
      otherResults.some(conflicted) ||
      new Set(otherResults.map(material)).size > 1
    if (generations.some((g) => g.generation === id)) continue
    generations.push({
      generation: id,
      scope: row.scope,
      jobId: row.jobId,
      input: row.executedInput,
      creation: { call, result: row },
      creationWindow: windowOf(call, row),
      explicitNominalAt: row.timing?.originalNominalAt,
      conflicted: conflict,
      presence: 'present',
      cancellation: 'none',
      materialRevision: '',
    })
  }
  for (const row of rows) {
    if (conflicted(row)) continue
    if (row.kind === 'listing') {
      for (const generation of generations.filter(
        (g) => (g.creation?.result.order ?? -1) <= row.order,
      )) {
        if (generation.presence === 'fired' || generation.presence === 'cancelled') continue
        const present = row.jobs.some((job) => job.jobId === generation.jobId)
        if (present) {
          generation.presence = 'present'
          generation.lastPresence = row
        } else if (row.complete) {
          generation.presence = 'absent'
          generation.lastPresence = row
        }
      }
      for (const job of row.jobs) {
        if (
          generations.some(
            (g) =>
              g.jobId === job.jobId &&
              g.presence === 'present' &&
              (g.creation?.result.order ?? -1) <= row.order,
          )
        )
          continue
        const id = stable([lineageKey(scope), 'legacy', job.jobId])
        const before = generations.find((g) => g.generation === id)
        if (before) {
          before.presence = 'present'
          before.input = { kind: 'cron', schedule: job.schedule, recurring: job.recurring }
          before.lastPresence = row
        } else
          generations.push({
            generation: id,
            scope: row.scope,
            jobId: job.jobId,
            input: { kind: 'cron', schedule: job.schedule, recurring: job.recurring },
            listedSince: row.observedAt,
            conflicted: false,
            presence: 'present',
            cancellation: 'none',
            lastPresence: row,
            materialRevision: '',
          })
      }
    } else if (
      row.kind === 'fire' ||
      row.kind === 'progress' ||
      row.kind === 'restoration' ||
      row.kind === 'resolution'
    ) {
      for (const g of generations) {
        if (!matchesTarget(g, row) || (g.creation?.result.order ?? -1) > row.order) continue
        if (row.kind === 'fire' && g.creation) {
          g.fire = row
          if (g.input.recurring === false) g.presence = 'fired'
        }
        if (
          row.kind === 'progress' &&
          g.input.recurring === true &&
          !g.conflicted &&
          row.throughNominalAt <= row.observedAt &&
          (g.progress === undefined || row.throughNominalAt >= g.progress.throughNominalAt)
        )
          g.progress = row
        if (row.kind === 'restoration' && g.presence !== 'fired' && g.presence !== 'cancelled') {
          g.restoration = row
          g.presence = row.status === 'present' ? 'present' : 'absent'
          g.lastPresence = row
        }
        if (row.kind === 'resolution' && g.creation) {
          g.conflicted = false
          g.explicitNominalAt = row.timing.originalNominalAt
          if (row.timing.createdAt !== undefined)
            g.creationWindow = {
              lo: row.timing.createdAt,
              hi: row.timing.createdAt,
              provenance: 'provider-time',
              clockEra: row.clockEra,
            }
        }
      }
    }
  }
  for (const operation of cancellationOperations(rows, conflicted)) {
    for (const g of generations) {
      if (
        (g.creation?.result.order ?? -1) > operation.order ||
        !operation.requested.some((item) => matchesTarget(g, { target: item }))
      )
        continue
      if (operation.confirmed.some((item) => matchesTarget(g, { target: item }))) {
        g.cancellation = 'confirmed'
        if (g.presence !== 'fired') g.presence = 'cancelled'
      } else if (g.cancellation !== 'confirmed')
        g.cancellation = operation.failed ? 'failed' : 'unconfirmed'
    }
  }
  for (const g of generations)
    g.materialRevision = stable([
      g.generation,
      g.input,
      g.creationWindow,
      g.explicitNominalAt,
      g.conflicted,
      g.progress?.throughNominalAt,
      g.presence,
      g.restoration?.status,
      g.restoration?.compactionCause?.kind,
    ])
  return generations.filter(
    (g) => g.creation || !generations.some((known) => known.creation && known.jobId === g.jobId),
  )
}

function derivePlacement(
  g: ReceiptGeneration,
  calendar: CalendarSource,
  budget: number,
): ReceiptPlacement {
  const sourceMatches =
    g.creation?.result.calendar.identity === calendar.identity &&
    g.creation.result.calendar.version === calendar.version
  const base = {
    generation: g.generation,
    evidenceRevision: stable([g.creationWindow, g.explicitNominalAt, g.conflicted]),
    calendar: g.creation?.result.calendar ?? {
      identity: calendar.identity,
      version: calendar.version,
    },
  }
  if (g.conflicted)
    return { ...base, candidates: [], provenance: 'unknown', reason: 'conflicting receipt' }
  if (g.explicitNominalAt !== undefined)
    return {
      ...base,
      candidates: [g.explicitNominalAt],
      localMinutes: [
        sourceMatches ? (readCalendarMinute(g.explicitNominalAt, calendar)?.minute ?? null) : null,
      ],
      provenance: 'explicit-provider',
    }
  const window = g.creationWindow
  if (!g.creation || !window || !g.input.schedule || !sourceMatches)
    return {
      ...base,
      candidates: [],
      provenance: 'unknown',
      reason: 'missing creation window or original calendar',
    }
  const candidates: number[] = []
  const localMinutes: number[] = []
  let after = Math.floor(window.lo / MINUTE) * MINUTE,
    inclusive = true,
    remaining = budget,
    gapAt: number | undefined
  for (let count = 0; count < 64 && remaining > 0; count++) {
    const found = nextCronOccurrence(g.input.schedule, {
      after,
      inclusive,
      zone: 'UTC',
      calendar,
      budget: remaining,
    })
    remaining -= found.work
    if (found.kind !== 'known')
      return {
        ...base,
        candidates,
        provenance: 'unknown',
        reason: found.kind + ':' + found.reason,
        gapAt,
      }
    if (found.gapAt !== undefined) gapAt = Math.min(gapAt ?? Infinity, found.gapAt)
    candidates.push(found.nominalAt)
    localMinutes.push(found.localMinute)
    const early = eligibilityBounds(found.nominalAt, g.input.recurring === true, found.localMinute)!
    if (found.nominalAt > window.hi && early.earliestEligibleAt > window.hi)
      return { ...base, candidates, localMinutes, provenance: 'derived-window', gapAt }
    after = found.nominalAt
    inclusive = false
  }
  return { ...base, candidates, provenance: 'unknown', reason: 'placement budget', gapAt }
}
export function recordReceiptPlacements(
  ledger: ScheduleEvidenceLedger,
  calendar: CalendarSource,
  scope: ScheduleScope,
  budget = 20_000,
): ScheduleEvidenceLedger {
  const placements = [...ledger.placements]
  const generations = receiptGenerations(ledger, scope).filter((g) => g.creation)
  for (const g of generations) {
    const revision = stable([g.creationWindow, g.explicitNominalAt, g.conflicted])
    const previous = [...placements]
      .reverse()
      .find((p) => p.generation === g.generation && p.evidenceRevision === revision)
    if (
      previous &&
      !(
        previous.provenance === 'unknown' &&
        previous.reason === 'missing creation window or original calendar' &&
        g.creationWindow &&
        g.creation?.result.calendar.identity === calendar.identity &&
        g.creation.result.calendar.version === calendar.version
      )
    )
      continue
    const placement = derivePlacement(
      g,
      calendar,
      Math.floor(Math.max(0, Math.min(20_000, budget)) / Math.max(1, generations.length)),
    )
    if (!previous || stable(previous) !== stable(placement)) placements.push(placement)
  }
  return placements.length === ledger.placements.length
    ? ledger
    : { ...ledger, revision: ledger.revision + 1, placements }
}
