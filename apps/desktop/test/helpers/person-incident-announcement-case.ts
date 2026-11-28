import { expect, it } from 'vitest'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { settle } from './persisted-wait-revision-cases'

interface PersonIncidentContext {
  host(): RuntimeHost
  create(): Promise<{ owner: string; work: { piece: string } }>
  waiting(owner: string, piece: string): void
  store(): SessionStore
  /** What the host announced since the list was last emptied. */
  shownChanges(): string[]
}

/** The host's private parts this case reaches; production code is not changed for it. */
interface Internals {
  workReconciler: { close(): void }
  writeIntoItsLedger(owner: string, event: TranscriptEvent): void
}

/**
 * Card 793 (Felix's red test): a person incident listed, then resolved, with no other change, is
 * announced to Waiting on you each time, through the same 'persons' publication as other queue
 * changes. The reconciler is closed so only the receipts written here move the count.
 */
export function registerPersonIncidentAnnouncementCase(
  context: PersonIncidentContext,
  tick: () => number,
): void {
  it('announces when the count of person incidents changes without a new turn', async () => {
    const { owner, work } = await context.create()
    const host = context.host() as unknown as Internals
    host.workReconciler.close()
    await settle()
    const shown = context.shownChanges()
    shown.length = 0
    context.waiting(owner, work.piece)
    await settle()
    expect(shown).toContain('persons')
    expect(context.host().workIncidentsForAPerson().rows).toHaveLength(0)

    const store = context.store()
    const revision = store.rootLines(work.piece)?.statusLine?.revision
    expect(revision).toBeDefined()
    const listed = {
      type: 'work_reconciliation',
      incident: 'fictional-incident-that-reached-the-person',
      piece: work.piece,
      kind: 'wait-needs-classification',
      since: tick(),
      waitKey: `${owner}:${store.theActiveGeneration(owner)}:${revision}`,
      step: 'person',
      outcome: 'listed',
    } as const

    shown.length = 0
    host.writeIntoItsLedger(owner, listed)
    await settle()
    expect(context.host().workIncidentsForAPerson().rows).toHaveLength(1)
    expect.soft(shown).toContain('persons')

    shown.length = 0
    host.writeIntoItsLedger(owner, { ...listed, step: 'resolved', outcome: 'resolved' })
    await settle()
    expect(context.host().workIncidentsForAPerson().rows).toHaveLength(0)
    expect(shown).toContain('persons')
  })
}
