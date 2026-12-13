import { expect, it, vi } from 'vitest'
import type { WindowStoreReader } from '../../src/main/database/window-read-protocol'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import type { WindowReadEngine } from '../../src/main/db/window-read-engine'
import type { RuntimeHost } from './test-host'
import type {
  ReconciliationPiece,
  WorkReconciler,
} from '../../src/main/runtime/work-reconciliation'
import { NO_CUTS_KEPT, turnsTheAppCutIn } from '../../src/main/turns-the-app-cut-file'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { settle } from './test-timing'

interface PendingCutContext {
  host(): RuntimeHost
  replaceHost(host: RuntimeHost): void
  create(): Promise<{ owner: string; work: { piece: string } }>
  store(): SessionStore
  build(reader?: WindowStoreReader): RuntimeHost
  openReconciliationReader(): WindowReadEngine
}

interface SweepInternals {
  workReconciler: WorkReconciler
  initialReconciliation?: Promise<void>
  reconciliationPiecesForHolders(
    holders: ReadonlySet<string>,
    snapshot?: unknown,
  ): readonly ReconciliationPiece[]
}

/**
 * Card 359: the sweep reads what a pending cut's closed turn drove in the worker's snapshot, so the
 * host recovers it without folding the holder's history again; without that read it recovers the
 * same. (Closing the host ends an open turn, so an open cut is pinned with the worker read itself.)
 */
/** Keeps a pending limit cut of `owner`'s `turn` where the next host reads it. */
export function keepAPendingLimitCut(
  db: AppDatabase,
  store: SessionStore,
  cut: { owner: string; turn: string; at: number; resetsAt: number },
): void {
  turnsTheAppCutIn(db).write({
    ...NO_CUTS_KEPT,
    cuts: {
      [cut.owner]: {
        turn: cut.turn,
        generation: store.theActiveGeneration(cut.owner),
        kind: 'limit',
        cutAt: cut.at,
        at: cut.at,
        provider: 'claude',
        profile: DEFAULT_PROFILE_ID,
        // A pending limit cut always knows its sign-in: one that does not is declined.
        expected: 'fictional-sign-in',
        noticeId: 'fictional-cut-notice',
        aPersonStartedIt: false,
        state: 'pending',
        resetsAt: cut.resetsAt,
      },
    },
  })
}

export function registerPendingCutSweepCase(
  context: PendingCutContext,
  clock: () => number,
  db: () => AppDatabase,
): void {
  it("a pending cut's closed turn is recovered the same with the worker's read", async () => {
    const { owner, work } = await context.create()
    const inside = () => context.host() as unknown as SweepInternals
    const delivery = context.host()['questionDelivery']
    delivery.writeIntoItsLedger(owner, {
      type: 'user_turn',
      text: 'Fictional work underway',
      drives: work.piece,
    } as unknown as Parameters<typeof delivery.writeIntoItsLedger>[1])
    delivery.writeIntoItsLedger(owner, {
      type: 'turn',
      state: 'completed',
    } as unknown as Parameters<typeof delivery.writeIntoItsLedger>[1])
    const store = context.store()
    const turn = store.theNewestTurn(owner)!
    await context.host().closeAll()
    expect(store.reconciliationCut(owner, turn)).toEqual(expect.any(Number))
    keepAPendingLimitCut(db(), store, { owner, turn, at: clock(), resetsAt: clock() + 3_600_000 })
    const engine = context.openReconciliationReader()
    const asked: unknown[] = []
    let withoutTheCut = false
    context.replaceHost(
      context.build({
        read: async (query) => {
          const result = engine.read(query)
          if (query.kind !== 'reconciliation-folds' || result.kind !== 'reconciliation-folds')
            return result
          asked.push(query)
          return withoutTheCut
            ? { ...result, reads: result.reads?.filter((one) => !one.key.includes(turn)) }
            : result
        },
        close: async () => engine.close(),
      }),
    )
    await inside().initialReconciliation
    await settle()
    // What the host decided for each row; the snapshot's rows carry no brief text to compare.
    const decided = (rows: readonly (ReconciliationPiece & { recoveryIncident?: unknown })[]) =>
      rows.map(({ piece, holder, disposition, issue, recoveryIncident }) =>
        structuredClone({ piece, holder, disposition, issue, recoveryIncident }),
      )
    const swept: ReturnType<typeof decided>[] = []
    const pieces = inside().reconciliationPiecesForHolders.bind(inside())
    inside().reconciliationPiecesForHolders = (holders, snapshot) => {
      const rows = pieces(holders, snapshot)
      if (snapshot !== undefined) swept.push(decided(rows))
      return rows
    }
    const direct = vi.spyOn(store, 'reconciliationDrivenByTurn')
    const sweep = async () => {
      asked.length = 0
      swept.length = 0
      direct.mockClear()
      await inside().workReconciler.run(new Set([owner]))
      await settle()
      expect(asked).toMatchObject([{ holders: [owner], cuts: [[owner, turn]] }])
      expect(swept).toHaveLength(1)
      return swept[0]!
    }

    const offered = await sweep()
    expect(direct).not.toHaveBeenCalled()
    expect(offered).toMatchObject([
      { piece: work.piece, recoveryIncident: { kind: 'recovery-pending' } },
    ])
    // Control: without the worker's read the host folds the cut itself and decides the same.
    withoutTheCut = true
    expect(await sweep()).toEqual(offered)
    expect(direct).toHaveBeenCalledWith(owner, turn)
  })
}
