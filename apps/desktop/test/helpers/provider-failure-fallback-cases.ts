import { expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { waitFor } from '../lib/f093-host'
import { settle } from './persisted-wait-revision-cases'

interface FailureFallbackContext {
  host(): RuntimeHost
  replaceHost(host: RuntimeHost): void
  create(): Promise<{ owner: string; work: { piece: string; label: string } }>
  store(): SessionStore
  build(): RuntimeHost
}

export function registerProviderFailureFallbackCases(
  context: FailureFallbackContext,
  tick: () => number,
  cycle: () => Promise<void>,
  noticeCount: (owner: string) => number,
): void {
  it.each(['person', 'unreadable episode'] as const)(
    'keeps the usual work reminder routing for provider-failed work with %s',
    async (route) => {
      const { owner, work } = await context.create()
      const giver = route === 'person' ? null : await context.create()
      await context.host().closeAll()
      const store = context.store()
      const piece = 'fictional-provider-failed-piece'
      const parent = giver?.work ?? work
      const givenBy = giver?.owner ?? null
      const brief = 'Fictional work that its provider could not finish.'
      const put = (event: TranscriptEvent) =>
        store.append(owner, store.nextOrdinal(owner), event, tick())
      store.recordGive(
        {
          piece,
          parent: parent.piece,
          number: 1,
          owner,
          givenBy,
          title: piece,
          brief,
          folder: null,
          inputs: [],
        },
        store.nextOrdinal(owner),
        {
          type: 'work_given',
          piece,
          parent: parent.piece,
          label: `${parent.label}.1`,
          givenBy,
          title: piece,
          brief,
        },
        tick(),
      )
      put({
        type: 'user_turn',
        text: brief,
        attribution: 'app_authored',
        appNotice: 'a-work-wait-needs-attention',
        drives: piece,
      })
      const failure = { message: 'The fictional model could not run.' }
      const terminalOrdinal = store.nextOrdinal(owner)
      put({ type: 'turn', state: 'failed', providerFailure: failure })
      expect(store.piecesOwnedBy(owner)).toContainEqual(
        expect.objectContaining({
          piece,
          stalledBecause: 'turn_ended',
          providerTurnFailure: { turnOrdinal: terminalOrdinal, ...failure },
        }),
      )
      expect(store.providerFailureEpisode(owner)).toMatchObject({ terminalOrdinal })
      put({
        type: 'work_reconciliation',
        incident: 'fictional-provider-failed-incident',
        piece,
        kind: 'stopped',
        cause: 'turn_ended',
        since: tick(),
        ...(giver === null
          ? { step: 'person', outcome: 'listed' }
          : {
              step: 'holder',
              outcome: 'failed',
              target: owner,
              messageId: 'fictional-holder-notice',
            }),
      })
      if (giver !== null) {
        const episode = store.providerFailureEpisode.bind(store)
        vi.spyOn(store, 'providerFailureEpisode').mockImplementation((holder, unread) =>
          holder === owner ? 'unknown' : episode(holder, unread),
        )
      }
      const host = context.build()
      context.replaceHost(host)
      if (giver === null) {
        expect(host.workIncidentsForAPerson().rows).toContainEqual(
          expect.objectContaining({ piece, kind: 'stopped', giver: null }),
        )
        return
      }
      await cycle()
      await waitFor(() => noticeCount(giver.owner) === 1, 'the ordinary notice for the giver')
      expect(store.reconciliationReceiptsForOwner(owner)).not.toContainEqual(
        expect.objectContaining({ kind: 'provider-turn-failed' }),
      )
    },
  )
}

/**
 * A failed turn's notice to its giver, when the app stopped after saving the plan and before the
 * message existed (787), next to the control with no plan: either way the restart sends one.
 */
export function registerOrphanedFailurePlanCase(
  context: FailureFallbackContext,
  tick: () => number,
  cycle: () => Promise<void>,
): void {
  it.each([false, true])(
    'tells the giver about a failed turn after restart (orphaned plan: %s)',
    async (orphanedPlan) => {
      const giver = await context.create()
      const { owner: holder } = await context.create()
      await context.host().closeAll()
      const store = context.store()
      const piece = 'fictional-refinish-bench'
      const brief = 'Refinish the bench.'
      const put = (event: TranscriptEvent) =>
        store.append(holder, store.nextOrdinal(holder), event, tick())
      store.recordGive(
        {
          piece,
          parent: giver.work.piece,
          number: 1,
          owner: holder,
          givenBy: giver.owner,
          title: brief,
          brief,
          folder: null,
          inputs: [],
        },
        store.nextOrdinal(holder),
        {
          type: 'work_given',
          piece,
          parent: giver.work.piece,
          label: `${giver.work.label}.1`,
          givenBy: giver.owner,
          title: brief,
          brief,
        },
        tick(),
      )
      put({ type: 'user_turn', text: brief, drives: piece })
      const terminalOrdinal = store.nextOrdinal(holder)
      put({ type: 'turn', state: 'failed', providerFailure: { message: 'Fictional error.' } })
      const episode = { generation: store.theActiveGeneration(holder), terminalOrdinal }
      expect(store.providerFailureEpisode(holder)).toMatchObject(episode)
      if (orphanedPlan) {
        put({
          type: 'work_reconciliation',
          incident: 'fictional-failure',
          kind: 'provider-turn-failed',
          episode,
          since: tick(),
          step: 'giver',
          outcome: 'planned',
          target: giver.owner,
          messageId: 'fictional-plan-without-message',
        })
        expect(
          store.providerFailureNoticeProgress(giver.owner, 'fictional-plan-without-message'),
        ).toBe('missing')
      }

      context.replaceHost(context.build())
      await cycle()
      await settle()
      const queued = store
        .events(giver.owner)
        .filter(
          ({ event }) =>
            event.type === 'message_queued' && event.appNotice === 'a-provider-turn-failed',
        )
      expect(queued).toHaveLength(1)
    },
  )
}
