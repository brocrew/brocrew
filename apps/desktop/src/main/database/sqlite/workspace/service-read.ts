import type { SessionStore } from '../../../db/session-store'
import { rowsUnreadOnce } from '../../../db/rows-unread'
import { TASK_IS_OPEN } from '../../../../shared/tasks'
import type { PieceRow } from '../../../../shared/task-contracts'
import type { ProfileBookSnapshot, WorkspaceServiceQueue } from '../../workspace'

export type WorkspaceServiceStore = Pick<SessionStore,
  'recordedOne' | 'parentOf' | 'rootOf' | 'piecesOwnedBy'>

export interface WorkspaceServiceRead {
  serviceOf(conversation: string, rootless?: boolean): string | 'unknown' | null
  servicesAreOn(): boolean
  queueOf(conversation: string): WorkspaceServiceQueue | null
  pieceItIsOn(conversation: string): PieceRow | null
  pieceToContinue(conversation: string, piecesItNamed: readonly string[]): string | false | null
}

/** Borrows the ONE current profile owner; all callbacks and store reads stay module-private. */
export function workspaceServiceRead(
  snapshot: () => ProfileBookSnapshot,
  store: WorkspaceServiceStore,
): WorkspaceServiceRead {
  const serviceOf = (conversation: string, rootlessReading?: boolean): string | 'unknown' | null => {
    const { read } = snapshot()
    if (read.readable) {
      for (const [identity, entry] of Object.entries(read.kept.profiles)) {
        if (entry.serviceConversation === conversation || entry.reserved === conversation)
          return identity
      }
    }
    const rootless = rootlessReading ??
      (store.recordedOne(conversation) !== null && store.parentOf(conversation) === null &&
        store.rootOf(conversation) === null)
    return rootless ? 'unknown' : null
  }
  const servicesAreOn = (): boolean => {
    const { read } = snapshot()
    return !read.readable || read.kept.servicesOff !== true
  }
  const queueOf = (conversation: string): WorkspaceServiceQueue | null => {
    const unread = rowsUnreadOnce()
    const open = store.piecesOwnedBy(conversation, unread).filter((one) => TASK_IS_OPEN[one.state])
    if (unread.count > 0 || unread.ledgersSkipped > 0) return null
    return {
      blocking: open.filter((one) => one.state !== 'waiting'),
      waiting: open.filter((one) => one.state === 'waiting'),
    }
  }
  const pieceItIsOn = (conversation: string): PieceRow | null => {
    const blocking = queueOf(conversation)?.blocking
    return blocking?.length === 1 ? (blocking[0] ?? null) : null
  }
  return {
    serviceOf,
    servicesAreOn,
    queueOf,
    pieceItIsOn,
    pieceToContinue(conversation, piecesItNamed) {
      const service = serviceOf(conversation)
      if (service === null) return null
      const on = service === 'unknown' || !servicesAreOn() ? null : pieceItIsOn(conversation)
      if (on === null || piecesItNamed.some((one) => one !== on.piece)) return false
      return on.piece
    },
  }
}
