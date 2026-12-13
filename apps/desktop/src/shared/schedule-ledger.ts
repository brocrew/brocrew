/**
 * The schedule evidence ledger: what a scheduling call and its result recorded, and how a record
 * is checked and stored. Split out of schedule-receipts.ts as a pure move.
 */

export const MINUTE = 60_000
// These are normalized host records, not native provider payload schemas.
export type ScheduleScope = {
  conversationId: string
  providerId: string
  lineageId: string
  sessionId: string
  childId?: string
}
export type CalendarStamp = { identity: string; version: string }
export type JobTarget = { jobId: string; generation: string }
type PublicCorrelation = {
  kind: 'provider-identity' | 'verified-public-correlation'
  reference: string
}
export type SchedulingInput =
  | { kind: 'cron'; schedule?: string; recurring?: boolean; promptRef?: string }
  | { kind: 'dynamic'; delay?: string; time?: string; stop?: boolean; targetGeneration?: string }
  | { kind: 'cancel'; target: JobTarget }
  | { kind: 'cancel'; targets: readonly JobTarget[] }
  | { kind: 'listing' | 'monitor' | 'unknown'; metadataRef?: string }
type ProviderTiming = {
  provenance: 'public-receipt'
  reference: string
  createdAt?: number
  originalNominalAt?: number
}
type ObservationBase = {
  schemaVersion: 1
  eventId: string
  scope: ScheduleScope
  order: number
  observedAt: number
  clockEra: string
  cliVersion: string
  adapterVersion: string
}
export type ScheduleObservation = ObservationBase &
  (
    | {
        kind: 'call'
        toolUseId: string
        action: string
        boundary: 'pre' | 'stream'
        delivery: 'live' | 'buffered'
        calendar: CalendarStamp
        input?: SchedulingInput
      }
    | {
        kind: 'result'
        toolUseId: string
        action: string
        boundary: 'post' | 'stream'
        delivery: 'live' | 'buffered'
        calendar: CalendarStamp
        outcome: 'success' | 'failed' | 'cancelled' | 'interrupted' | 'unknown'
        executedInput?: SchedulingInput
        jobId?: string
        timing?: ProviderTiming
        confirmedTargets?: readonly JobTarget[]
      }
    | {
        kind: 'listing'
        complete: boolean
        dropped: number
        jobs: readonly { jobId: string; schedule?: string; recurring?: boolean }[]
        reference: string
      }
    | { kind: 'lifecycle'; phase: 'started' | 'stopped' | 'compacted' }
    | { kind: 'fire'; target: JobTarget; proof: PublicCorrelation; turnRef: string }
    | { kind: 'progress'; target: JobTarget; proof: PublicCorrelation; throughNominalAt: number }
    | {
        kind: 'restoration'
        target: JobTarget
        proof: PublicCorrelation
        status: 'present' | 'absent' | 'expired' | 'dropped'
        compactionCause?: PublicCorrelation
      }
    | { kind: 'resolution'; target: JobTarget; proof: PublicCorrelation; timing: ProviderTiming }
  )
export type Call = Extract<ScheduleObservation, { kind: 'call' }>
export type Result = Extract<ScheduleObservation, { kind: 'result' }>
export type CreationWindow = {
  lo: number
  hi: number
  provenance: 'provider-time' | 'pre/post-execution-bracket'
  clockEra: string
}
export type ReceiptPlacement = {
  generation: string
  evidenceRevision: string
  candidates: readonly number[]
  localMinutes?: readonly (number | null)[]
  provenance: 'explicit-provider' | 'derived-window' | 'unknown'
  calendar: CalendarStamp
  gapAt?: number
  reason?: string
}
export type ScheduleEvidenceLedger = {
  schemaVersion: 1
  revision: number
  persistedRevision: number
  storageReference?: string
  observations: readonly ScheduleObservation[]
  conflicts: readonly string[]
  placements: readonly ReceiptPlacement[]
}
export type ReceiptGeneration = {
  generation: string
  scope: ScheduleScope
  jobId: string
  input: Extract<SchedulingInput, { kind: 'cron' }>
  listedSince?: number
  creation?: { call: Call; result: Result }
  creationWindow?: CreationWindow
  explicitNominalAt?: number
  conflicted: boolean
  presence: 'present' | 'absent' | 'fired' | 'cancelled'
  cancellation: 'none' | 'unconfirmed' | 'failed' | 'confirmed'
  lastPresence?: ScheduleObservation
  fire?: Extract<ScheduleObservation, { kind: 'fire' }>
  progress?: Extract<ScheduleObservation, { kind: 'progress' }>
  restoration?: Extract<ScheduleObservation, { kind: 'restoration' }>
  materialRevision: string
}

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 16_384
const optionalText = (v: unknown) => v === undefined || text(v)
const integer = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
export const instant = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && Number.isFinite(new Date(v).getTime())
const minute = (v: unknown): v is number => instant(v) && v % MINUTE === 0
const stamp = (v: unknown) => object(v) && text(v.identity) && text(v.version)
const target = (v: unknown) => object(v) && text(v.jobId) && text(v.generation)
const targets = (v: unknown, allowEmpty = false) =>
  Array.isArray(v) &&
  v.length <= 256 &&
  (allowEmpty || v.length > 0) &&
  v.every(target) &&
  new Set(v.map((row) => stable([(row as JobTarget).jobId, (row as JobTarget).generation])))
    .size === v.length
const proof = (v: unknown) =>
  object(v) &&
  ['provider-identity', 'verified-public-correlation'].includes(String(v.kind)) &&
  text(v.reference)
const timing = (v: unknown) =>
  object(v) &&
  v.provenance === 'public-receipt' &&
  text(v.reference) &&
  (v.createdAt === undefined || instant(v.createdAt)) &&
  (v.originalNominalAt === undefined || minute(v.originalNominalAt)) &&
  (v.createdAt !== undefined || v.originalNominalAt !== undefined)
function input(v: unknown): boolean {
  if (!object(v)) return false
  if (v.kind === 'cron')
    return (
      optionalText(v.schedule) &&
      (v.recurring === undefined || typeof v.recurring === 'boolean') &&
      optionalText(v.promptRef)
    )
  if (v.kind === 'dynamic')
    return (
      optionalText(v.delay) &&
      optionalText(v.time) &&
      (v.stop === undefined || typeof v.stop === 'boolean') &&
      optionalText(v.targetGeneration)
    )
  if (v.kind === 'cancel')
    return v.targets === undefined ? target(v.target) : v.target === undefined && targets(v.targets)
  return ['listing', 'monitor', 'unknown'].includes(String(v.kind)) && optionalText(v.metadataRef)
}
export function cancellationTargets(value: SchedulingInput | undefined): readonly JobTarget[] {
  if (value?.kind !== 'cancel') return []
  return 'target' in value ? [value.target] : value.targets
}
export function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (object(v))
    return (
      '{' +
      Object.keys(v)
        .filter((k) => v[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + stable(v[k]))
        .join(',') +
      '}'
    )
  return JSON.stringify(v) ?? 'null'
}
export function scopeKey(scope: ScheduleScope): string {
  return stable([
    scope.conversationId,
    scope.providerId,
    scope.lineageId,
    scope.sessionId,
    scope.childId ?? null,
  ])
}
export function lineageKey(scope: ScheduleScope): string {
  return stable([scope.conversationId, scope.providerId, scope.lineageId, scope.childId ?? null])
}

export function validateScheduleObservation(
  value: unknown,
): { kind: 'valid'; observation: ScheduleObservation } | { kind: 'invalid'; reason: string } {
  try {
    if (!object(value) || !object(value.scope)) return { kind: 'invalid', reason: 'missing scope' }
    const scope = value.scope
    if (
      value.schemaVersion !== 1 ||
      !text(value.eventId) ||
      !['conversationId', 'providerId', 'lineageId', 'sessionId'].every((key) =>
        text(scope[key]),
      ) ||
      !optionalText(scope.childId) ||
      !integer(value.order) ||
      !instant(value.observedAt) ||
      !text(value.clockEra) ||
      !text(value.cliVersion) ||
      !text(value.adapterVersion)
    )
      return { kind: 'invalid', reason: 'incomplete scope, version or original observation' }
    let valid = false
    if (value.kind === 'call' || value.kind === 'result') {
      valid =
        text(value.toolUseId) &&
        text(value.action) &&
        stamp(value.calendar) &&
        ['live', 'buffered'].includes(String(value.delivery))
      if (value.kind === 'call')
        valid =
          valid &&
          ['pre', 'stream'].includes(String(value.boundary)) &&
          (value.input === undefined || input(value.input))
      else
        valid =
          valid &&
          ['post', 'stream'].includes(String(value.boundary)) &&
          ['success', 'failed', 'cancelled', 'interrupted', 'unknown'].includes(
            String(value.outcome),
          ) &&
          (value.executedInput === undefined || input(value.executedInput)) &&
          optionalText(value.jobId) &&
          (value.timing === undefined || timing(value.timing))
      if (value.kind === 'result' && value.confirmedTargets !== undefined) {
        const requested = cancellationTargets(value.executedInput as SchedulingInput | undefined)
        valid =
          valid &&
          value.action === 'cancel' &&
          value.outcome === 'success' &&
          targets(value.confirmedTargets, true) &&
          Array.isArray(value.confirmedTargets) &&
          value.confirmedTargets.every((row) =>
            requested.some(
              (item) =>
                object(row) && item.jobId === row.jobId && item.generation === row.generation,
            ),
          )
      }
    } else if (value.kind === 'listing') {
      valid =
        typeof value.complete === 'boolean' &&
        integer(value.dropped) &&
        (!value.complete || value.dropped === 0) &&
        text(value.reference) &&
        Array.isArray(value.jobs) &&
        value.jobs.every(
          (row) =>
            object(row) &&
            text(row.jobId) &&
            optionalText(row.schedule) &&
            (row.recurring === undefined || typeof row.recurring === 'boolean'),
        )
    } else if (value.kind === 'lifecycle')
      valid = ['started', 'stopped', 'compacted'].includes(String(value.phase))
    else if (value.kind === 'fire')
      valid = target(value.target) && proof(value.proof) && text(value.turnRef)
    else if (value.kind === 'progress')
      valid = target(value.target) && proof(value.proof) && minute(value.throughNominalAt)
    else if (value.kind === 'restoration')
      valid =
        target(value.target) &&
        proof(value.proof) &&
        ['present', 'absent', 'expired', 'dropped'].includes(String(value.status)) &&
        (value.compactionCause === undefined || proof(value.compactionCause))
    else if (value.kind === 'resolution')
      valid = target(value.target) && proof(value.proof) && timing(value.timing)
    if (!valid) return { kind: 'invalid', reason: 'unvalidated scheduling metadata' }
    // Copy only declared metadata: raw payloads and prompts are never retained here.
    const pick = (v: unknown, keys: string[]) =>
      object(v)
        ? Object.fromEntries(keys.filter((key) => v[key] !== undefined).map((key) => [key, v[key]]))
        : undefined
    const cleanInput = (v: unknown) => {
      if (!object(v)) return undefined
      if (v.kind === 'cancel')
        return Array.isArray(v.targets)
          ? { kind: 'cancel', targets: v.targets.map((row) => pick(row, ['jobId', 'generation'])) }
          : { kind: 'cancel', target: pick(v.target, ['jobId', 'generation']) }
      if (v.kind === 'cron') return pick(v, ['kind', 'schedule', 'recurring', 'promptRef'])
      if (v.kind === 'dynamic')
        return pick(v, ['kind', 'delay', 'time', 'stop', 'targetGeneration'])
      return pick(v, ['kind', 'metadataRef'])
    }
    const base = {
      schemaVersion: 1 as const,
      eventId: value.eventId,
      scope: pick(scope, ['conversationId', 'providerId', 'lineageId', 'sessionId', 'childId']),
      order: value.order,
      observedAt: value.observedAt,
      clockEra: value.clockEra,
      cliVersion: value.cliVersion,
      adapterVersion: value.adapterVersion,
    }
    const byKind: Record<string, string[]> = {
      call: ['toolUseId', 'action', 'boundary', 'delivery', 'calendar', 'input'],
      result: [
        'toolUseId',
        'action',
        'boundary',
        'delivery',
        'calendar',
        'outcome',
        'executedInput',
        'jobId',
        'timing',
        'confirmedTargets',
      ],
      listing: ['complete', 'dropped', 'jobs', 'reference'],
      lifecycle: ['phase'],
      fire: ['target', 'proof', 'turnRef'],
      progress: ['target', 'proof', 'throughNominalAt'],
      restoration: ['target', 'proof', 'status', 'compactionCause'],
      resolution: ['target', 'proof', 'timing'],
    }
    const allowed = ['kind', ...byKind[String(value.kind)]!]
    const fields = Object.fromEntries(
      allowed.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]),
    )
    for (const key of ['input', 'executedInput'])
      if (fields[key] !== undefined) fields[key] = cleanInput(value[key])
    for (const key of ['proof', 'compactionCause'])
      if (fields[key] !== undefined) fields[key] = pick(value[key], ['kind', 'reference'])
    if (fields.target !== undefined) fields.target = pick(value.target, ['jobId', 'generation'])
    if (fields.calendar !== undefined)
      fields.calendar = pick(value.calendar, ['identity', 'version'])
    if (fields.timing !== undefined)
      fields.timing = pick(value.timing, [
        'provenance',
        'reference',
        'createdAt',
        'originalNominalAt',
      ])
    if (Array.isArray(fields.jobs))
      fields.jobs = fields.jobs.map((job) => pick(job, ['jobId', 'schedule', 'recurring']))
    if (Array.isArray(fields.confirmedTargets))
      fields.confirmedTargets = fields.confirmedTargets.map((row) =>
        pick(row, ['jobId', 'generation']),
      )
    return {
      kind: 'valid',
      observation: JSON.parse(JSON.stringify({ ...base, ...fields })) as ScheduleObservation,
    }
  } catch {
    return { kind: 'invalid', reason: 'unreadable scheduling metadata' }
  }
}

export function emptyScheduleEvidence(): ScheduleEvidenceLedger {
  return {
    schemaVersion: 1,
    revision: 0,
    persistedRevision: 0,
    observations: [],
    conflicts: [],
    placements: [],
  }
}
export function recordScheduleObservation(
  ledger: ScheduleEvidenceLedger,
  value: unknown,
): { ledger: ScheduleEvidenceLedger; accepted: boolean; reason?: string } {
  const validated = validateScheduleObservation(value)
  if (validated.kind !== 'valid') return { ledger, accepted: false, reason: validated.reason }
  const event = validated.observation
  const before = ledger.observations.find(
    (row) => row.eventId === event.eventId && scopeKey(row.scope) === scopeKey(event.scope),
  )
  if (before) {
    if (stable(before) === stable(event)) return { ledger, accepted: true }
    const key = stable([scopeKey(event.scope), event.eventId])
    if (ledger.conflicts.includes(key))
      return { ledger, accepted: false, reason: 'conflicting observation' }
    return {
      ledger: { ...ledger, revision: ledger.revision + 1, conflicts: [...ledger.conflicts, key] },
      accepted: false,
      reason: 'conflicting observation',
    }
  }
  return {
    ledger: {
      ...ledger,
      revision: ledger.revision + 1,
      observations: [...ledger.observations, event],
    },
    accepted: true,
  }
}
export function confirmSchedulePersistence(
  ledger: ScheduleEvidenceLedger,
  acknowledgment: { revision: number; storageReference: string },
): ScheduleEvidenceLedger {
  return acknowledgment.revision === ledger.revision && text(acknowledgment.storageReference)
    ? {
        ...ledger,
        persistedRevision: ledger.revision,
        storageReference: acknowledgment.storageReference,
      }
    : ledger
}
