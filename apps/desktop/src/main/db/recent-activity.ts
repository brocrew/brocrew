import { agentName } from '../../shared/runtime-ipc'
import { pathTail } from '../../shared/path-tail'
import { actedByFrom } from '../../shared/who-did-it'
import {
  RECENT_ACTIVITY_LINES,
  type ActivityLine,
  type RecentActivityReading,
} from '../../shared/recent-activity'
import { ledgersSkippedOf, type ActivityRow, type SessionStore } from './session-store'

/** All rows and names belong to the worker's single read-only snapshot. */
export function recentActivity(
  store: SessionStore,
  from: number,
  to: number,
): RecentActivityReading {
  const read = store.activityWindow(from, to)
  const roster = store.agentIdentities()
  const names = new Map<string, string>()
  let rowsUnread = read.rowsUnread
  const candidates: {
    row: ActivityRow
    piece: string
    what: ActivityLine['what']
    register: ActivityLine['register']
    /** Who stopped it, when the row says: a conversation, or a person. */
    stoppedBy: string | null
  }[] = []
  const skipped = new Set<string>()
  const lines: ActivityLine[] = []
  for (const row of read.rows) {
    const event = row.event
    let what: ActivityLine['what']
    let register: ActivityLine['register'] = 'observed'
    let stoppedBy: string | null = null
    switch (event.type) {
      case 'work_given':
        what = 'started'
        break
      case 'work_replied':
        if (event.outcome === 'blocked') continue
        if (event.outcome !== 'done' && event.outcome !== 'failed') {
          rowsUnread++
          continue
        }
        what = event.outcome === 'done' ? 'finished' : 'failed'
        register = 'claimed'
        break
      case 'work_taken_back':
      case 'work_closed':
        what = 'stopped'
        stoppedBy = whoStopped(event)
        break
      default:
        continue
    }
    candidates.push({ row, piece: event.piece, what, register, stoppedBy })
  }
  candidates.sort(
    (a, b) =>
      b.row.at - a.row.at ||
      (a.row.sessionId < b.row.sessionId
        ? -1
        : a.row.sessionId > b.row.sessionId
          ? 1
          : b.row.ordinal - a.row.ordinal),
  )
  const selected = candidates.slice(0, RECENT_ACTIVITY_LINES)
  const pieces = store.activityWorkNames(selected.map(({ piece }) => piece))
  const nameOf = (session: string): string => {
    let name = names.get(session)
    if (name === undefined) {
      const profile = store.identityOf(session)?.profileSlug ?? null
      name =
        profile === null
          ? pathTail(store.recordedOne(session)?.cwd ?? '') || session
          : agentName(profile, roster)
      names.set(session, name)
    }
    return name
  }
  for (const { row, piece: pieceId, what, register, stoppedBy } of selected) {
    try {
      const piece = pieces.get(pieceId)
      if (piece == null) throw new Error('the activity piece could not be named')
      // A stop names who stopped it; a row naming nobody this app can name keeps the holder.
      const name =
        stoppedBy === 'a-person'
          ? 'You'
          : stoppedBy !== null && store.recordedOne(stoppedBy) !== null
            ? nameOf(stoppedBy)
            : nameOf(row.sessionId)
      lines.push({
        id: `${row.sessionId}:${String(row.ordinal)}`,
        at: row.at,
        what,
        register,
        piece: { id: pieceId, ...piece },
        agent: name,
        conversation: row.sessionId,
      })
    } catch {
      // A ledger whose pieces cannot be named is incomplete, never an empty success.
      skipped.add(row.sessionId)
    }
  }
  const complete = lines.filter(
    (line) => line.conversation === null || !skipped.has(line.conversation),
  )
  complete.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    window: { from, to },
    read: {
      walk: read.walk,
      ledgers: read.ledgers,
      rowsUnread,
      ...ledgersSkippedOf((read.ledgersSkipped ?? 0) + skipped.size),
    },
    lines: complete,
    capped: candidates.length > RECENT_ACTIVITY_LINES,
  }
}

/** Who a stop row says stopped the piece: a conversation's id, `'a-person'`, or `null` for neither. */
function whoStopped(event: {
  readonly by: string | null
  readonly actor?: unknown
}): string | null {
  if (event.actor === undefined) return event.by ?? 'a-person'
  const actor = actedByFrom(event.actor)
  if (actor.who === 'an-agent') return actor.agent
  return actor.who === 'a-person' ? 'a-person' : null
}
