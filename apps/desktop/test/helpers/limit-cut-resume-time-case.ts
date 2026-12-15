import { expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from './test-host'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { keepAPendingLimitCut } from './pending-cut-sweep-case'
import { pendingRecoveryOf } from './pending-recovery-of'

interface LimitCutContext {
  host(): RuntimeHost
  replaceHost(host: RuntimeHost): void
  create(): Promise<{ owner: string; work: { piece: string } }>
  store(): SessionStore
  build(): RuntimeHost
}

/**
 * Card 747: a limit cut's recovery names the moment the host will continue it, the later of its own
 * turn's reset and a limit of its provider that still stands.
 */
export function registerLimitCutResumeTimeCase(
  context: LimitCutContext,
  clock: () => number,
  db: () => AppDatabase,
): void {
  const record = (owner: string, event: TranscriptEvent) => {
    const delivery = context.host()['questionDelivery']
    delivery.writeIntoItsLedger(owner, event as Parameters<typeof delivery.writeIntoItsLedger>[1])
  }
  it('a limit cut picks up again when the host will continue it, not before a limit that still stands', async () => {
    const { owner, work } = await context.create()
    record(owner, { type: 'user_turn', text: 'Fictional work underway', drives: work.piece })
    const store = context.store()
    const turn = store.theNewestTurn(owner)!
    // The cut turn's own limit resets in 500 s; a weekly limit of the same provider stands for 2 days.
    const itsOwnReset = clock() + 500_000
    const theWeekly = clock() + 2 * 24 * 3_600_000
    record(owner, {
      type: 'error',
      message: `claude is rate-limited (seven_day) — the turn may stall until it resets; resets ${new Date(theWeekly).toISOString()}`,
      fatal: false,
    } as TranscriptEvent)
    await context.host().closeAll()
    keepAPendingLimitCut(db(), store, { owner, turn, at: clock(), resetsAt: itsOwnReset })
    context.replaceHost(context.build())
    record(owner, {
      type: 'work_reconciliation',
      incident: 'already-listed',
      piece: work.piece,
      kind: 'stopped',
      since: clock(),
      step: 'person',
      outcome: 'listed',
    })
    // The host waits for the latest stopped limit of the provider before it continues the cut
    // (runtime-host.ts wakeTheLimitsCuts: the reset is the later of the turn's own and this).
    const waitsFor = (
      context.host() as unknown as {
        limitHold: {
          theResetItWaitsFor(provider: Provider, account: string | null): number | null
        }
      }
    ).limitHold.theResetItWaitsFor('claude', 'fictional-sign-in')
    expect(waitsFor).toBe(theWeekly)
    // What the app waits for must be that moment, not the cut turn's own reset.
    expect(pendingRecoveryOf(context.host(), work.piece)).toMatchObject({
      kind: 'recovery-pending',
      recovery: { because: 'usage-limit', resumesAt: theWeekly },
    })
  })
}
