import type { SessionStore } from '../../src/main/db/session-store'
import type { PieceRow } from '../../src/shared/task-contracts'
import type { RuntimeHost, RuntimeEventSink } from './test-host'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { waitFor } from '../lib/host-fixture'
import { pollUntil } from './test-timing'

/** The newest permission card a conversation has not answered yet, if there is one. */
export function openCardOn(
  ledger: (sessionId: string) => TranscriptEvent[],
  sessionId: string,
): string | null {
  const events = ledger(sessionId)
  const answered = new Set(
    events.flatMap((event) => (event.type === 'user_decision' ? [event.requestId] : [])),
  )
  const open = events.flatMap((event) =>
    event.type === 'permission_request' && !answered.has(event.id) ? [event.id] : [],
  )
  return open.at(-1) ?? null
}

/**
 * Waits until `until` holds, answering whatever card the conversation is parked on at each look,
 * claiming the conversation first if that is refused. Bounded: 400 looks of 10 ms.
 */
export const anUnblockingWait =
  (
    current: () => {
      ledger: (sessionId: string) => TranscriptEvent[]
      host: Pick<RuntimeHost, 'claimSession' | 'respondPermission'>
      window: RuntimeEventSink
    },
  ) =>
  (sessionId: string, until: () => boolean, what: string): Promise<void> =>
    pollUntil(
      async () => {
        if (until()) return true
        const { ledger, host, window } = current()
        const card = openCardOn(ledger, sessionId)
        if (card !== null) {
          try {
            await host.respondPermission(sessionId, card, { outcome: 'allow' }, window)
          } catch {
            host.claimSession(sessionId, window)
            await host.respondPermission(sessionId, card, { outcome: 'allow' }, window)
          }
        }
        return false
      },
      what,
      { attempts: 400, intervalMs: 10 },
    )

/** The newest permission card, once the ledger holds more than `after` of them. */
export const permissionCardOn =
  (ledger: (sessionId: string) => TranscriptEvent[]) =>
  async (sessionId: string, after = 0): Promise<string> => {
    await waitFor(
      () => ledger(sessionId).filter((event) => event.type === 'permission_request').length > after,
      'the card the turn parks on',
    )
    const card = ledger(sessionId)
      .filter((event) => event.type === 'permission_request')
      .at(-1)
    if (card === undefined) throw new Error('no permission request on the ledger')
    return card.id
  }

/** Allow the existing permission and wait for its provider turn terminal. */
export async function finishPermissionTurn(
  ledger: (sessionId: string) => TranscriptEvent[],
  host: Pick<RuntimeHost, 'claimSession' | 'respondPermission'>,
  window: RuntimeEventSink,
  claimed: Set<string>,
  sessionId: string,
): Promise<void> {
  const before = ledger(sessionId).filter((event) => event.type === 'turn').length
  const id = await permissionCardOn(ledger)(sessionId)
  if (!claimed.has(sessionId)) {
    host.claimSession(sessionId, window)
    claimed.add(sessionId)
  }
  await host.respondPermission(sessionId, id, { outcome: 'allow' }, window)
  await waitFor(
    () => ledger(sessionId).filter((event) => event.type === 'turn').length > before,
    'the turn to reach its own terminal',
  )
}

/** Readers follow the current host and store when a fixture rebuilds them. */
export function permissionTurnFixture(
  current: () => {
    store: SessionStore
    host: Pick<RuntimeHost, 'claimSession' | 'respondPermission'>
    window: RuntimeEventSink
    claimed: Set<string>
  },
) {
  const ledger = (sessionId: string): TranscriptEvent[] =>
    current()
      .store.events(sessionId)
      .map((entry) => entry.event)
  const finish = (sessionId: string): Promise<void> => {
    const { host, window, claimed } = current()
    return finishPermissionTurn(ledger, host, window, claimed, sessionId)
  }
  const pieceGivenTo = (worker: string): PieceRow => {
    const row = current().store.piecesOwnedBy(worker).at(-1)
    if (row === undefined) throw new Error(`no piece in ${worker}`)
    return row
  }
  return { ledger, finish, pieceGivenTo }
}
