import { agentName } from '../../../../shared/runtime-ipc'
import { pathTail } from '../../../../shared/path-tail'
import { MAX_DIGEST_SPAN_MS, WINDOW_WAS_CHOSEN } from '../../../../shared/digest'
import { ledgersSkippedOf, type SessionStore } from '../../../db/session-store'
import { distilSkipping } from '../../../runtime/digest'
import type { LedgerDigest } from '../../ledger'

export function createSqliteDigestReader(
  store: Pick<
    SessionStore,
    'agentIdentities' | 'identityOf' | 'recordedOne' | 'digestWindow' | 'conversationsHeldByNoAgent'
  >,
): LedgerDigest {
  return {
    async read(from, to) {
      if (!(to > from) || to - from > MAX_DIGEST_SPAN_MS) {
        throw new Error(
          `a digest window must end after it starts and span at most ` +
            `${String(MAX_DIGEST_SPAN_MS)} ms: ${String(from)}..${String(to)}`,
        )
      }
      const identities = store.agentIdentities()
      const names = new Map<string, string>()
      const name = (id: string): string => {
        const held = names.get(id)
        if (held !== undefined) return held
        const profile = store.identityOf(id)?.profileSlug ?? null
        const word =
          profile === null
            ? pathTail(store.recordedOne(id)?.cwd ?? '') || id
            : agentName(profile, identities)
        names.set(id, word)
        return word
      }
      const started = performance.now()
      const { read, distilled } = distilSkipping(store.digestWindow(from, to), name)
      return {
        window: { from, to },
        limit: { says: WINDOW_WAS_CHOSEN },
        digest: {
          sessions: new Set(read.rows.map((row) => row.sessionId)).size,
          read: {
            walk: read.walk,
            ledgers: read.ledgers,
            rowsUnread: read.rowsUnread,
            ...ledgersSkippedOf(read.ledgersSkipped),
          },
          lines: distilled.lines,
          gaps: distilled.gaps,
          fanOut: distilled.fanOut,
        },
        heldByNoAgent: store.conversationsHeldByNoAgent(),
        cost: { totalMs: +(performance.now() - started).toFixed(2) },
      }
    },
  }
}
