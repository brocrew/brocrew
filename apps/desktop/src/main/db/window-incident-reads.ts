import { AsyncLocalStorage } from 'node:async_hooks'
import { serialize } from 'node:v8'
import type { SessionStore } from './session-store'
import { rowsUnreadOnce, type RowsUnread } from '../../shared/rows-unread'
import type { LimitsWriterStamp } from '../database/limits-checks'
import type { WindowWriterStamp } from '../database/window-writer-stamp'
import { sameWindowContent, type WindowContentStamp } from '../database/window-stamps'
import {
  type IncidentReading,
  type IncidentFact,
  type IncidentHistory,
  type WindowIncidents,
  type WindowReconciliationFolds,
  type ReconciliationFoldReading,
  type RecordedRead,
  recordedReadKey,
} from '../database/window-read-protocol'
import { WindowReadUnavailable } from '../database/window-reads'

export const INCIDENT_READ_LIMIT = { entries: 512, bytes: 4 * 1024 * 1024 } as const

/**
 * A reconciliation reply without the folds and reads that read anything in `touched`, or whose
 * reads were bound to no id: a store read inside `run` makes those itself.
 */
export function untouchedPart(
  reply: WindowReconciliationFolds,
  touched: ReadonlySet<string>,
): WindowReconciliationFolds {
  const untouched = (deps: readonly string[] | undefined) =>
    deps !== undefined && !deps.some((id) => touched.has(id))
  return {
    kind: 'reconciliation-folds',
    owners: reply.owners.filter((owner) => untouched(owner.deps)),
    reads: (reply.reads ?? []).filter((read) => untouched(read.deps)),
  }
}
type Kept = { value: unknown; bytes: number }

/** Supplies worker facts to one window answer, or reuses complete synchronous reads. */
export class WindowIncidentReads {
  private readonly context = new AsyncLocalStorage<{
    active: boolean
    owners?: ReadonlyMap<string, IncidentReading>
    folds?: ReadonlyMap<string, ReconciliationFoldReading>
    reads?: ReadonlyMap<string, RecordedRead>
    roots?: ReadonlyMap<string, IncidentHistory['roots'][number]>
    reported?: ReadonlyMap<string, IncidentFact<readonly string[]>>
  }>()
  private readonly kept = new Map<string, Kept>()
  private stamp: WindowContentStamp | null = null
  private bytes = 0
  private epoch = 0

  constructor(
    private readonly window: () => WindowWriterStamp | null,
    private readonly content: () => LimitsWriterStamp | null,
  ) {}

  invalidate(): void {
    this.kept.clear()
    this.bytes = 0
    this.stamp = null
    this.epoch++
  }

  run<T>(answer: () => T, snapshot?: WindowIncidents | WindowReconciliationFolds): T {
    const scope = {
      active: true,
      ...(snapshot === undefined
        ? {}
        : snapshot.kind === 'reconciliation-folds'
          ? {
              folds: new Map(snapshot.owners.map((row) => [row.sessionId, row])),
              reads: new Map((snapshot.reads ?? []).map((read) => [read.key, read])),
            }
          : {
              owners: new Map(snapshot.owners.map((row) => [row.sessionId, row])),
              roots: new Map(
                snapshot.owners.flatMap((row) =>
                  row.history.roots.map((root) => [root[0], root] as const),
                ),
              ),
              reported: new Map(snapshot.reported),
              reads: new Map((snapshot.reads ?? []).map((read) => [read.key, read])),
            }),
    }
    try {
      return this.context.run(scope, answer)
    } finally {
      scope.active = false
    }
  }

  waitTarget(
    owner: string,
    piece: string,
    unread: RowsUnread,
  ): { state: IncidentHistory['states'][number][1] | null } | undefined {
    const scope = this.context.getStore()
    if (scope?.active !== true || scope.owners === undefined) return undefined
    const row = scope.owners.get(owner)
    if (row === undefined) throw new WindowReadUnavailable()
    for (const ordinal of row.history.statesSkipped) unread.in(owner)(ordinal)
    return { state: row.history.states.find(([id]) => id === piece)?.[1] ?? null }
  }

  private sample(): WindowContentStamp | null {
    try {
      const window = this.window()
      const content = this.content()
      return window === null || content === null ? null : { window, content }
    } catch {
      return null
    }
  }

  private read<T>(key: string, read: (unread: RowsUnread) => T, unread?: RowsUnread): T {
    const before = this.sample()
    if (!sameWindowContent(this.stamp, before)) this.invalidate()
    this.stamp = before
    const kept = this.kept.get(key)
    if (kept !== undefined) {
      this.kept.delete(key)
      this.kept.set(key, kept)
      return structuredClone(kept.value) as T
    }
    const epoch = this.epoch
    const own = rowsUnreadOnce()
    const counting: RowsUnread = {
      in: (session) => (ordinal) => {
        own.in(session)(ordinal)
        unread?.in(session)(ordinal)
      },
      get count() {
        return own.count
      },
      get ledgersSkipped() {
        return own.ledgersSkipped
      },
    }
    const value = read(counting)
    const after = this.sample()
    if (epoch !== this.epoch || !sameWindowContent(before, after)) {
      this.invalidate()
      return value
    }
    if (own.count !== 0 || own.ledgersSkipped !== 0) return value
    const bytes = serialize([key, value]).byteLength
    if (bytes > INCIDENT_READ_LIMIT.bytes) return value
    this.kept.set(key, { value: structuredClone(value), bytes })
    this.bytes += bytes
    while (this.kept.size > INCIDENT_READ_LIMIT.entries || this.bytes > INCIDENT_READ_LIMIT.bytes) {
      const oldest = this.kept.entries().next().value!
      this.bytes -= oldest[1].bytes
      this.kept.delete(oldest[0])
    }
    return value
  }

  store(original: SessionStore): SessionStore {
    const current = () => {
      const scope = this.context.getStore()
      if (scope?.active !== true || scope.owners === undefined) return undefined
      return scope.owners
    }
    const fact = (
      id: string,
      unread: RowsUnread | undefined,
      kind: 'messages' | 'stop' | 'pieces' | 'routes',
    ) => {
      const owners = current()
      if (owners === undefined) return undefined
      const row = owners.get(id)
      if (row === undefined) throw new WindowReadUnavailable()
      for (const ordinal of row[`${kind}Skipped`]) unread?.in(id)(ordinal)
      return row
    }
    const pieceFacts = (id: string, unread?: RowsUnread) => {
      const scope = this.context.getStore()
      if (scope?.active !== true || scope.folds === undefined) return fact(id, unread, 'pieces')
      const row = scope.folds.get(id)
      if (row !== undefined) for (const ordinal of row.piecesSkipped) unread?.in(id)(ordinal)
      return row
    }
    // A read the worker made for this reconciliation group, with the rows it could not read.
    const recorded = (parts: readonly unknown[], unread?: RowsUnread) => {
      const scope = this.context.getStore()
      if (scope?.active !== true) return undefined
      const read = scope.reads?.get(recordedReadKey(parts))
      if (read === undefined) return undefined
      for (const [session, ordinal] of read.skipped) unread?.in(session)(ordinal)
      return { value: structuredClone(read.value) }
    }
    const valueOf = <T>(fact: IncidentFact<T> | undefined): T => {
      if (fact == null) throw new WindowReadUnavailable()
      return structuredClone(fact.value)
    }
    // The snapshot leaves brief text out; reading it falls back like any omitted fact.
    const withoutBrief = <T extends object>(rows: readonly T[]) =>
      structuredClone(rows).map(
        (row) =>
          Object.defineProperty(row, 'brief', {
            enumerable: false,
            get: () => {
              throw new WindowReadUnavailable()
            },
          }) as T & { readonly brief: never },
      )
    const history = (owner: string) => {
      const owners = current()
      if (owners === undefined) return undefined
      const row = owners.get(owner)
      if (row === undefined) throw new WindowReadUnavailable()
      return row.history
    }
    return new Proxy(original, {
      get: (store, key) => {
        if (key === 'rootLines' || key === 'turnBlockRootLines')
          return (piece: string) => {
            if (current() === undefined) return store[key](piece)
            const root = this.context.getStore()?.roots?.get(piece)
            return key === 'rootLines' ? valueOf(root?.[1]) : valueOf(root?.[2])
          }
        if (key === 'reconciliationReceipts')
          return (owner: string, piece: string) => {
            const row = history(owner)
            return row === undefined
              ? store.reconciliationReceipts(owner, piece)
              : valueOf(row.receipts.find(([id]) => id === piece)?.[1])
          }
        if (key === 'reconciliationRecovery')
          return (owner: string) => {
            const row = history(owner)
            return row === undefined ? store.reconciliationRecovery(owner) : valueOf(row.recovery)
          }
        if (key === 'theNewestTurn')
          return (owner: string) => {
            const row = history(owner)
            return row === undefined ? store.theNewestTurn(owner) : row.newestTurn
          }
        if (key === 'reconciliationDrivenByTurn')
          return (owner: string, turn: string) => {
            const row = history(owner)
            if (row === undefined) {
              const read = recorded([key, owner, turn])
              return read === undefined
                ? store.reconciliationDrivenByTurn(owner, turn)
                : (read.value as ReturnType<SessionStore['reconciliationDrivenByTurn']>)
            }
            if (turn !== row.newestTurn) throw new WindowReadUnavailable()
            return valueOf(row.driven)
          }
        if (key === 'whenAPersonLastWrote')
          return (owner: string) => {
            const row = history(owner)
            return row === undefined ? store.whenAPersonLastWrote(owner) : valueOf(row.lastPerson)
          }
        if (key === 'legacyOrdinaryStallWasReported')
          return (owner: string, piece: string, giver: string) => {
            const row = history(owner)
            return row === undefined
              ? store.legacyOrdinaryStallWasReported(owner, piece, giver)
              : valueOf(row.legacy.find(([id, by]) => id === piece && by === giver)?.[2])
          }
        if (key === 'workReportedTo')
          return (giver: string) =>
            current() === undefined
              ? store.workReportedTo(giver)
              : new Set(valueOf(this.context.getStore()?.reported?.get(giver)))
        if (key === 'reconciliationOwners')
          return (includeProviderFailureNotices = false) => {
            if (includeProviderFailureNotices) return store.reconciliationOwners(true)
            const owners = current()
            return owners === undefined ? store.reconciliationOwners() : [...owners.keys()]
          }
        if (key === 'reconciliationWork')
          return (holders?: ReadonlySet<string>, unread?: RowsUnread) => {
            const scope = this.context.getStore()
            const owners = scope?.active === true ? (scope.folds ?? scope.owners) : undefined
            if (owners === undefined) return store.reconciliationWork(holders, unread)
            return [...(holders ?? owners.keys())].flatMap((id) => {
              const row = pieceFacts(id, unread)
              return row === undefined
                ? store.reconciliationWork(new Set([id]), unread)
                : withoutBrief(row.work)
            })
          }
        if (key === 'openPiecesOf')
          return (id: string, unread?: RowsUnread) => {
            const row = pieceFacts(id, unread)
            return row === undefined ? store.openPiecesOf(id, unread) : withoutBrief(row.pieces)
          }
        if (key === 'routedRequestsOf')
          return (id: string, unread?: RowsUnread) => {
            const row = fact(id, unread, 'routes')
            if (row !== undefined) return structuredClone(row.routes)
            const read = recorded([key, id], unread)
            return read === undefined
              ? store.routedRequestsOf(id, unread)
              : (read.value as ReturnType<SessionStore['routedRequestsOf']>)
          }
        if (key === 'providerFailureEpisode')
          return (...args: Parameters<SessionStore['providerFailureEpisode']>) => {
            const read = args.length === 1 ? recorded([key, args[0]]) : undefined
            return read === undefined
              ? store.providerFailureEpisode(...args)
              : (read.value as ReturnType<SessionStore['providerFailureEpisode']>)
          }
        if (key === 'reconciliationReceiptsForOwner')
          return (owner: string) => {
            const read = recorded([key, owner])
            return read === undefined
              ? store.reconciliationReceiptsForOwner(owner)
              : (read.value as ReturnType<SessionStore['reconciliationReceiptsForOwner']>)
          }
        if (key === 'providerFailureNoticeProgress')
          return (target: string, messageId: string) => {
            const read = recorded([key, target, messageId])
            return read === undefined
              ? store.providerFailureNoticeProgress(target, messageId)
              : (read.value as ReturnType<SessionStore['providerFailureNoticeProgress']>)
          }
        if (key === 'workById')
          return (piece: string) => {
            const read = recorded([key, piece])
            return read === undefined
              ? store.workById(piece)
              : (read.value as ReturnType<SessionStore['workById']>)
          }
        if (key === 'piecesGivenBy')
          return (giver: string, unread?: RowsUnread, only?: 'open') => {
            const read = only === 'open' ? recorded([key, giver, only], unread) : undefined
            return read === undefined
              ? store.piecesGivenBy(giver, unread, only)
              : withoutBrief(read.value as ReturnType<SessionStore['piecesGivenBy']>)
          }
        if (key === 'workAnAskerShows')
          return (asker: string, piece: string | null, unread?: RowsUnread) => {
            const read = recorded([key, asker, piece], unread)
            return read === undefined
              ? store.workAnAskerShows(asker, piece, unread)
              : (read.value as ReturnType<SessionStore['workAnAskerShows']>)
          }
        if (key === 'piecesOwnedBy')
          return (owner: string, unread?: RowsUnread) => {
            const read = recorded([key, owner], unread)
            return read === undefined
              ? store.piecesOwnedBy(owner, unread)
              : withoutBrief(read.value as ReturnType<SessionStore['piecesOwnedBy']>)
          }
        if (key === 'messagesWaitingIn')
          return (id: string, unread?: RowsUnread, maximumRows?: number) => {
            const row = fact(id, unread, 'messages')
            if (row !== undefined) {
              if (maximumRows !== undefined) throw new WindowReadUnavailable()
              return structuredClone(row.messages)
            }
            return this.context.getStore()?.active === true
              ? this.read(
                  JSON.stringify([key, id, maximumRows]),
                  (note) => store.messagesWaitingIn(id, note, maximumRows),
                  unread,
                )
              : store.messagesWaitingIn(id, unread, maximumRows)
          }
        if (key === 'lastAskToStop')
          return (id: string, unread?: RowsUnread, source?: 'work_interrupted') => {
            if (source !== undefined) return store.lastAskToStop(id, unread, source)
            const row = fact(id, unread, 'stop')
            if (row !== undefined) return structuredClone(row.stop)
            return this.context.getStore()?.active === true
              ? this.read(
                  JSON.stringify([key, id]),
                  (note) => store.lastAskToStop(id, note),
                  unread,
                )
              : store.lastAskToStop(id, unread)
          }
        const value: unknown = Reflect.get(store, key, store)
        return typeof value === 'function' ? value.bind(store) : value
      },
    })
  }
}
