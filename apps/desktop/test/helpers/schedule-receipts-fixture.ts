import { expect } from 'vitest'
import { createIntlCalendar, type CalendarSource } from '../../src/shared/schedule-wake'
import {
  emptyScheduleEvidence,
  planReceiptSchedule,
  receiptGenerations,
  recordReceiptPlacements,
  validateScheduleObservation,
  type ScheduleEvidenceLedger,
  type ScheduleObservation,
  type ScheduleScope,
} from '../../src/shared/schedule-receipts'

/**
 * The fictional calendar, scope and paired observations the schedule-receipts clean-room tests
 * record, split from `schedule-receipts-clean-room.test.ts` (1,098 lines).
 */
export const at = (s: string) => Date.parse(s)
export const now = at('2026-10-07T10:00:10Z'),
  nominal = at('2026-10-07T11:00:00Z')
export const DAY = 24 * 60 * 60_000
export const scope: ScheduleScope = {
  conversationId: 'fictional-conversation',
  providerId: 'fictional-provider',
  lineageId: 'lineage',
  sessionId: 'session',
}
export const calendar: CalendarSource = {
  ...createIntlCalendar('UTC'),
  identity: 'fixture-host',
  version: 'fixture-v1',
}
const emptyDelivery = { acceptedIds: [] as string[], mailbox: [] }
/** Notices this app has told, as the host hands them to the planner: by id, with no mailbox. */
export const told = (...notices: (readonly { id: string }[])[]) => ({
  acceptedIds: notices.flat().map((notice) => notice.id),
  mailbox: [],
})
let sequence = 0
export function base(eventId: string, observedAt = now, ownScope = scope) {
  return {
    schemaVersion: 1 as const,
    eventId,
    scope: ownScope,
    order: ++sequence,
    observedAt,
    clockEra: 'clock-a',
    cliVersion: 'fictional-cli',
    adapterVersion: 'fixture-adapter-v1',
  }
}
export function pair(
  id = 'job',
  opts: {
    schedule?: string
    recurring?: boolean
    lo?: number
    hi?: number
    explicit?: boolean
    scope?: ScheduleScope
    stream?: boolean
  } = {},
): ScheduleObservation[] {
  const actual = {
    kind: 'cron' as const,
    schedule: opts.schedule ?? '0 11 * * *',
    recurring: opts.recurring ?? false,
    promptRef: 'fictional-prompt-row',
  }
  const lo = opts.lo ?? now - 9_000,
    hi = opts.hi ?? now - 8_000
  return [
    {
      ...base(`${id}-call-${sequence}`, lo, opts.scope),
      kind: 'call',
      toolUseId: `call-${id}-${sequence}`,
      action: 'create',
      boundary: opts.stream ? 'stream' : 'pre',
      delivery: 'live',
      calendar,
      input: actual,
    },
    {
      ...base(`${id}-result-${sequence}`, hi, opts.scope),
      kind: 'result',
      toolUseId: `call-${id}-${sequence - 1}`,
      action: 'create',
      boundary: opts.stream ? 'stream' : 'post',
      delivery: 'live',
      calendar,
      outcome: 'success',
      executedInput: actual,
      jobId: id,
      ...(opts.explicit
        ? {
            timing: {
              provenance: 'public-receipt' as const,
              reference: 'fictional-public-timing',
              originalNominalAt: nominal,
            },
          }
        : {}),
    },
  ]
}
export function record(ledger: ScheduleEvidenceLedger, ...rows: ScheduleObservation[]) {
  const observations = rows.map((row) => {
    const validated = validateScheduleObservation(row)
    expect(validated.kind).toBe('valid')
    if (validated.kind !== 'valid') throw new Error(validated.reason)
    return validated.observation
  })
  return {
    ...ledger,
    revision: ledger.revision + observations.length,
    observations: [...ledger.observations, ...observations],
  }
}
export function created(rows: readonly ScheduleObservation[] = pair(), source = calendar) {
  return recordReceiptPlacements(record(emptyScheduleEvidence(), ...rows), source, scope)
}
export function plan(
  ledger: ScheduleEvidenceLedger,
  options: Partial<Parameters<typeof planReceiptSchedule>[2]> = {},
  ownScope = scope,
) {
  return planReceiptSchedule(ledger, ownScope, {
    now,
    wakeLeadMs: 30_000,
    calendar,
    clockEra: 'clock-a',
    clockContinuous: true,
    noticeDelivery: emptyDelivery,
    ...options,
  })
}
export function jobTarget(ledger: ScheduleEvidenceLedger, index = 0) {
  const g = receiptGenerations(ledger, scope)[index]!
  return { jobId: g.jobId, generation: g.generation }
}
export const cause = { kind: 'provider-identity' as const, reference: 'fictional-causal-frame' }
export const context = {
  zone: 'host',
  wakeLeadMs: 30_000,
  calendarIdentity: calendar.identity,
  calendarVersion: calendar.version,
  clockEra: 'clock-a',
}

export function deletePair(
  input: Extract<
    NonNullable<Extract<ScheduleObservation, { kind: 'call' }>['input']>,
    { kind: 'cancel' }
  >,
  ownScope = scope,
): [
  Extract<ScheduleObservation, { kind: 'call' }>,
  Extract<ScheduleObservation, { kind: 'result' }>,
] {
  const toolUseId = `delete-use-${sequence}`
  return [
    {
      ...base(`delete-call-${sequence}`, now, ownScope),
      kind: 'call',
      toolUseId,
      action: 'cancel',
      boundary: 'stream',
      delivery: 'live',
      calendar,
      input,
    },
    {
      ...base(`delete-result-${sequence}`, now, ownScope),
      kind: 'result',
      toolUseId,
      action: 'cancel',
      boundary: 'stream',
      delivery: 'live',
      calendar,
      outcome: 'success',
      executedInput: input,
    },
  ]
}
