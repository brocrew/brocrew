import type { SessionStore } from '../../../db/session-store'
import { WorkAncestryRead } from '../../../runtime/work-ancestry'
import { transcriptMessageForDisplay } from '../../../providers/error-presentation'
import type {
  HistoryAncestryEffect,
  HistoryAncestrySeed,
  LedgerHistoryPageOutcome,
  LedgerHistoryPages,
  LedgerWindowQuery,
} from '../../ledger'

export type HistoryPageReads = Pick<
  SessionStore,
  'recordedOne' | 'turnWindow' | 'ancestryContext' | 'humanFinalsInWindow' | 'latestHumanAnswers'
>

export function createSqliteHistoryPages(read: HistoryPageReads): LedgerHistoryPages {
  return {
    async read(sessionId, options, seed) {
      return materializeHistoryPage(read, sessionId, options, seed)
    },
  }
}

export function materializeHistoryPage(
  read: HistoryPageReads,
  sessionId: string,
  options: LedgerWindowQuery,
  seed?: HistoryAncestrySeed,
): LedgerHistoryPageOutcome {
  let ancestry: HistoryAncestryEffect | undefined
  try {
    const provider = read.recordedOne(sessionId)?.provider
    const window = read.turnWindow(sessionId, options)
    const first = window.entries[0]
    const last = window.entries.at(-1)
    const cached = options.before === undefined ? seed : undefined
    const ancestryContext =
      cached?.from === window.from && cached.through === (last?.ordinal ?? -1)
        ? cached.context
        : read.ancestryContext(
            sessionId,
            window.entries,
            last?.ordinal ?? -1,
            options.maxEvents,
          )
    const pageOrdinals = new Set(window.entries.map((row) => row.ordinal))
    let ancestryPosition = 0
    const projected = ancestryContext.epochs.map((epoch, index) => {
      const rows: (typeof window.entries)[number][] = []
      while (
        ancestryPosition < window.entries.length &&
        window.entries[ancestryPosition]!.ordinal <= epoch.through
      ) {
        rows.push(window.entries[ancestryPosition++]!)
      }
      const contextRows = epoch.entries.filter((row) => !pageOrdinals.has(row.ordinal))
      const ancestryRows = [
        ...new Map([...epoch.entries, ...rows].map((row) => [row.ordinal, row])).values(),
      ].sort((a, b) => a.ordinal - b.ordinal)
      const reading = new WorkAncestryRead()
      reading.seed(
        ancestryRows.map((row) => row.event),
        epoch,
      )
      return {
        first: rows[0]?.ordinal,
        reading: {
          ...reading.read(),
          after: epoch.after,
          ...(index > 0 || rows[0]?.event.type === 'conversation_reset'
            ? { reset: true as const }
            : {}),
        },
        contextRows,
        ancestryRows,
        epoch,
      }
    })
    const final = projected.at(-1)
    if (final !== undefined) {
      ancestry = {
        rows: final.ancestryRows,
        epoch: final.epoch,
        seed: {
          from: window.from,
          through: last?.ordinal ?? -1,
          context: ancestryContext,
        },
      }
    }
    const firstReadings = new Map(projected.map((one) => [one.first, one]))
    const workAncestry = projected[0]?.reading ?? new WorkAncestryRead().read()
    const humanFinals =
      first === undefined || last === undefined
        ? new Map()
        : read.humanFinalsInWindow(sessionId, first.ordinal, last.ordinal)
    const page = {
      workAncestry,
      entries: window.entries.map((entry) => ({
        ...transcriptMessageForDisplay(entry, provider),
        ...(firstReadings.has(entry.ordinal)
          ? {
              workAncestry: firstReadings.get(entry.ordinal)!.reading,
              ancestryContext: firstReadings.get(entry.ordinal)!.contextRows,
            }
          : {}),
        ...(entry.event.type === 'assistant_message'
          ? { humanFinal: humanFinals.get(entry.ordinal) ?? null }
          : {}),
      })),
      from: window.from,
      hasOlder: window.hasOlder,
      turnAligned: window.turnAligned,
      ...(options.before === undefined
        ? { humanAnswers: read.latestHumanAnswers(sessionId) }
        : {}),
      ...(window.toolsInForce === undefined
        ? {}
        : {
            toolsInForce: {
              ordinal: window.toolsInForce.ordinal,
              at: window.toolsInForce.at,
              event:
                window.toolsInForce.event.type === 'tool_inventory'
                  ? transcriptMessageForDisplay(window.toolsInForce, provider).event
                  : window.toolsInForce.event,
            },
          }),
    }
    return { ok: true, page, ...(ancestry === undefined ? {} : { ancestry }) }
  } catch (error) {
    return { ok: false, error, ...(ancestry === undefined ? {} : { ancestry }) }
  }
}
