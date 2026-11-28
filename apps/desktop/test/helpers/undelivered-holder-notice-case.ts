import { expect, it } from 'vitest'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { incidentSays } from '../../src/renderer/src/lib/work-waits'

interface UndeliveredNoticeContext {
  host(): RuntimeHost
  replaceHost(host: RuntimeHost): void
  create(): Promise<{ owner: string; work: { piece: string } }>
  store(): SessionStore
  build(): RuntimeHost
  cycle(): Promise<void>
}

/**
 * A reminder to a holder whose piece has no giver, handed over and then taken off the queue
 * unsent: Waiting on you names who it was for, and the holder is not counted as told.
 */
export function registerUndeliveredHolderNoticeCase(
  context: UndeliveredNoticeContext,
  tick: () => number,
): void {
  it('does not report the holder as told when a queued reminder was never sent', async () => {
    const { owner, work } = await context.create()
    await context.host().closeAll()
    const store = context.store()
    const put = (event: TranscriptEvent) =>
      store.append(owner, store.nextOrdinal(owner), event, tick())
    const messageId = 'fictional-undelivered-reminder'
    const since = tick()
    const text = 'Name what the fictional task is waiting for.'
    put({
      type: 'work_status_set',
      piece: work.piece,
      line: 'Waiting for the fictional job',
      by: owner,
      waiting: true,
    })
    const revision = store.rootLines(work.piece)?.statusLine?.revision
    expect(revision).toBeDefined()
    const waitKey = `${owner}:${store.theActiveGeneration(owner)}:${revision}`
    put({
      type: 'message_queued',
      messageId,
      text,
      kind: 'notice',
      appNotice: 'a-work-wait-needs-attention',
      attribution: 'app_authored',
    })
    put({
      type: 'work_reconciliation',
      incident: 'fictional-incident',
      piece: work.piece,
      kind: 'wait-needs-classification',
      since,
      waitKey,
      step: 'holder',
      outcome: 'delivered',
      target: owner,
      messageId,
    })
    put({
      type: 'message_unqueued',
      messageId,
      reason: 'abandoned',
      text,
      appNotice: 'a-work-wait-needs-attention',
      attribution: 'app_authored',
    })
    expect(store.reconciliationDelivery(owner, messageId)).toBe('not-delivered')

    context.replaceHost(context.build())
    await context.cycle()
    const incidents = context.host().workIncidentsForAPerson().rows
    const incident = incidents.find((row) => row.piece === work.piece)
    expect(incident).toMatchObject({ kind: 'notice-not-delivered', giver: null })
    expect(incidentSays(incident!, tick())).not.toContain('notice to its giver')
    expect(incident?.told?.holder).toBeUndefined()
  })
}
