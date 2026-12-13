import { expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import {
  NO_CUTS_KEPT,
  turnsTheAppCutIn,
  type CutRecord,
} from '../../src/main/turns-the-app-cut-file'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'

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
    ;(
      context.host() as unknown as {
        writeIntoItsLedger(owner: string, event: TranscriptEvent): void
      }
    ).writeIntoItsLedger(owner, event)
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
    const cut: CutRecord = {
      turn,
      generation: store.theActiveGeneration(owner),
      kind: 'limit',
      cutAt: clock(),
      at: clock(),
      provider: 'claude',
      profile: DEFAULT_PROFILE_ID,
      // A pending limit cut always knows its sign-in: one that does not is declined.
      expected: 'fictional-sign-in',
      noticeId: 'fictional-cut-notice',
      aPersonStartedIt: false,
      state: 'pending',
      resetsAt: itsOwnReset,
    }
    turnsTheAppCutIn(db()).write({ ...NO_CUTS_KEPT, cuts: { [owner]: cut } })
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
        theResetItWaitsFor(provider: Provider, account: string | null): number | null
      }
    ).theResetItWaitsFor('claude', 'fictional-sign-in')
    expect(waitsFor).toBe(theWeekly)
    // What the person is shown must be that moment, not the cut turn's own reset.
    expect(context.host().workIncidentsForAPerson().rows).toMatchObject([
      {
        piece: work.piece,
        kind: 'recovery-pending',
        recovery: { because: 'usage-limit', resumesAt: theWeekly },
      },
    ])
  })
}
