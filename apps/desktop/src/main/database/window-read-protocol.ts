import { z } from 'zod'
import { transcriptTarget } from '../../shared/transcript-target'
import { MAX_ACTIVITY_SPAN_MS } from '../../shared/recent-activity'
import { ENDED_UNANSWERED } from '../../shared/persons-questions-read'
import { RECENT_ACTIVITY_LINES, type RecentActivityReading } from '../../shared/recent-activity'
import { FOREST_PAGE, FOREST_WINDOWS } from '../../shared/the-whole-forest'
import { WORK_UNDER_PAGE, type WorkUnder } from '../../shared/work-under'
import type { ForestFirstRead } from './forest-first-read'
import type { SessionStore } from '../db/session-store'
import type { PieceRow } from '../../shared/task-contracts'
import type { SkipNote } from '../../shared/rows-unread'
import type { WindowFact, WindowWorkReading } from './window-work-reading'

import { checkpointRow, type CheckpointRow } from '../db/window-fold-checkpoint'

const targetPosition = z
  .object({
    ordinal: z.number().int().nonnegative().safe(),
    before: z.number().int().nonnegative().safe(),
    requestContext: z
      .array(
        z
          .object({
            ordinal: z.number().int().nonnegative().safe(),
            payload: z.string(),
            created_at: z.number(),
          })
          .strict(),
      )
      .max(2),
  })
  .strict()

const conversationId = z.string().min(1).max(512)
const conversationIds = z.array(conversationId)
/**
 * `changed` names the ledgers whose folds changed since the token's read. `touched`, when
 * given, names the conversations writes touched since the last answered incidents read was
 * asked.
 */
const foldReuse = z
  .object({
    token: z.string(),
    changed: conversationIds,
    touched: conversationIds.optional(),
    routing: z.object({ snapshot: z.string(), touched: conversationIds }).strict().optional(),
  })
  .strict()
/** A listing is always read whole, so it carries no routing base to answer a delta against. */
const listingReuse = foldReuse.extend({ routing: z.undefined().optional() })

const givenWork = z.object({ sessionId: conversationId, reuse: foldReuse.optional() }).strict()

export const windowReadQuery = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('target-history'),
      sessionId: conversationId,
      target: transcriptTarget,
    })
    .strict(),
  z
    .object({
      kind: z.literal('forest'),
      asked: z
        .object({
          scope: z.discriminatedUnion('is', [
            z.object({ is: z.literal('the-workspace'), window: z.enum(FOREST_WINDOWS) }).strict(),
            z
              .object({
                is: z.literal('the-tree-of'),
                conversation: conversationId,
                window: z.enum(FOREST_WINDOWS).optional(),
              })
              .strict(),
          ]),
          measuredFrom: z.number().int().nonnegative().safe(),
          running: conversationIds,
          hidden: conversationIds,
          insteadOf: z.array(z.tuple([conversationId, conversationId])),
        })
        .strict(),
      reuse: foldReuse.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('forest-nodes'),
      conversations: conversationIds.min(1).max(FOREST_PAGE),
      drawn: conversationIds,
      hidden: conversationIds,
      reuse: foldReuse.optional(),
    })
    .strict(),
  z.object({ kind: z.literal('routes'), reuse: foldReuse.optional() }).strict(),
  z.object({ kind: z.literal('listing'), reuse: listingReuse.optional() }).strict(),
  z
    .object({
      kind: z.literal('publication'),
      reuse: foldReuse.optional(),
      kept: z.array(z.object({ piece: z.string(), resources: z.array(z.string()) }).strict()),
    })
    .strict(),
  z.object({ kind: z.literal('incidents'), reuse: foldReuse.optional() }).strict(),
  z.object({ kind: z.literal('checkpoint'), reuse: foldReuse.optional() }).strict(),
  z
    .object({
      kind: z.literal('reconciliation-folds'),
      holders: conversationIds,
      reuse: foldReuse.optional(),
      /** Holders with an unsent cut, each with its cut turn. */
      cuts: z.array(z.tuple([conversationId, z.string()])).optional(),
    })
    .strict(),
  z.object({ kind: z.literal('reconciliation-owners') }).strict(),
  z
    .object({
      kind: z.literal('link-state'),
      nameNeeded: z.boolean(),
      sessionId: conversationId,
      represented: conversationIds,
      reuse: foldReuse.optional(),
    })
    .strict(),
  givenWork.extend({ kind: z.literal('work-given') }),
  givenWork.extend({ kind: z.literal('work-given-edges') }),
  z
    .object({
      kind: z.literal('work-under'),
      level: z.enum(['under', 'held-by']),
      of: conversationId,
      list: z.enum(['open', 'ended']),
      past: z.number().int().positive().safe().optional(),
      limit: z.number().int().positive().max(WORK_UNDER_PAGE),
      reuse: foldReuse.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('pieces-given'),
      givers: conversationIds.min(1),
      /** Also what the holders of that open work gave, so one read answers both. */
      andTheirHolders: z.literal(true).optional(),
      reuse: foldReuse.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('board-given'),
      givers: conversationIds.min(1),
      listing: z.enum(['open', 'ended', 'all']),
      limit: z.number().int().nonnegative().safe(),
      kept: conversationIds,
      reuse: foldReuse.optional(),
    })
    .strict(),
  z.object({ kind: z.literal('schedule-evidence'), sessionId: conversationId }).strict(),
  z
    .object({
      kind: z.literal('activity'),
      from: z.number().int().nonnegative().safe(),
      to: z.number().int().nonnegative().safe(),
    })
    .strict()
    .refine(({ from, to }) => to > from && to - from <= MAX_ACTIVITY_SPAN_MS),
  z
    .object({
      kind: z.literal('files'),
      sessionId: z.string().min(1).max(512),
      givers: z.array(z.string().min(1).max(512)),
      reuse: foldReuse.optional(),
    })
    .strict(),
  z
    .object({ kind: z.literal('open-requests'), requests: z.array(z.string().min(1).max(512)) })
    .strict(),
])
export type WindowReadQuery = z.infer<typeof windowReadQuery>

/** The kinds whose reads keep the folds they make for a later read to reuse, token or not. */
const KINDS_THAT_KEEP_FOLDS: ReadonlySet<WindowReadQuery['kind']> = new Set([
  'routes',
  'listing',
  'publication',
  'incidents',
  'checkpoint',
])
/** The kinds whose wire shape has a `reuse` field: the ones that may carry a fold token. */
const KINDS_THAT_TAKE_A_TOKEN: ReadonlySet<WindowReadQuery['kind']> = new Set(
  windowReadQuery.options.filter((one) => 'reuse' in one.shape).map((one) => one.shape.kind.value),
)

/** The queries whose wire shape has a `reuse` field. */
export type WindowReadQueryWithAToken = Extract<WindowReadQuery, { reuse?: unknown }>

/** Whether this query may carry a fold token. */
export function takesAFoldToken(query: WindowReadQuery): query is WindowReadQueryWithAToken {
  return KINDS_THAT_TAKE_A_TOKEN.has(query.kind)
}

/** Whether a read of this kind keeps its folds even when it is sent without a token. */
export function keepsFoldsWithoutAToken(kind: WindowReadQuery['kind']): boolean {
  return KINDS_THAT_KEEP_FOLDS.has(kind)
}

/**
 * Whether the worker keeps the folds this read makes: always for the kinds above; for the other
 * kinds that take a token (work, files, the Graph, the reconciliation sweep and the link read, which
 * read the same folds) only when the read carries one.
 */
export function keepsFolds(query: WindowReadQuery): boolean {
  return keepsFoldsWithoutAToken(query.kind) || ('reuse' in query && query.reuse !== undefined)
}
/**
 * The reads that judge the worker's kept per-conversation readings by what was touched, and only
 * then use them (card 1360).
 */
export function judgesReadings(kind: WindowReadQuery['kind']): boolean {
  return kind === 'listing' || kind === 'routes' || kind === 'incidents'
}
export type SkippedRow = Parameters<SkipNote>[0]
export interface RoutingReading {
  readonly sessionId: string
  readonly requests: ReturnType<SessionStore['routedRequestsOf']>
  readonly skipped: readonly SkippedRow[]
}
export interface WindowRoutes {
  readonly kind: 'routes'
  readonly routes: readonly RoutingReading[]
  readonly questions: ReturnType<SessionStore['questionsAPersonMustAnswer']>
  readonly decisions: ReturnType<SessionStore['decisionsAwaitingAPerson']>
  readonly cacheToken?: string
  readonly work?: WindowWorkReading
  readonly snapshot?: string
}
export interface WindowListingStates {
  readonly kind: 'listing'
  readonly startedHereCounts: ReturnType<SessionStore['startedHereCounts']>
  readonly cacheToken?: string
  readonly routes: readonly RoutingReading[]
  readonly work: WindowWorkReading
}
interface WindowPublication {
  readonly kind: 'publication'
  readonly states: WindowRoutes | null
  readonly files: ReturnType<SessionStore['filesKept']>
  readonly failedFiles: readonly string[]
  readonly roster: ReturnType<SessionStore['agentIdentities']> | null
}
interface WindowWorkGiven {
  readonly kind: 'work-given'
  readonly work: ReturnType<SessionStore['workGivenOutBy']>
  /** The ids its statements were bound to; absent when one was bound to none (card 1378). */
  readonly deps?: readonly string[]
}
interface WindowWorkGivenEdges {
  readonly kind: 'work-given-edges'
  readonly work: ReturnType<SessionStore['workThisOneGaveOut']>
  readonly deps?: readonly string[]
}
/** One page of the pieces straight under a piece, with the counts of the whole level. */
interface WindowWorkUnder {
  readonly kind: 'work-under'
  readonly level: WorkUnder
  readonly deps?: readonly string[]
}
/** What the givers gave that is still open, folded in the worker, without briefs. */
interface WindowPiecesGiven {
  readonly kind: 'pieces-given'
  readonly pieces: WindowFact<readonly Omit<PieceRow, 'brief'>[]>
}
/**
 * What a `list_tasks` board can show of what its givers gave: every open piece, every ended one
 * still the caller's to read, and the newest ended ones the listing asked for; the rest counted.
 */
interface WindowBoardGiven {
  readonly kind: 'board-given'
  readonly given: WindowFact<{
    readonly rows: ReturnType<SessionStore['piecesGivenBy']>
    readonly rest: Readonly<Record<string, number>>
  }>
}
/** The rows a conversation's scheduling evidence is built from, read where main does not wait. */
interface WindowScheduleEvidence {
  readonly kind: 'schedule-evidence'
  readonly rows: ReturnType<SessionStore['scheduleEvidenceRows']>['rows']
  readonly cut: boolean
}
export interface WindowLinkState {
  readonly kind: 'link-state'
  /** The conversation itself when a change of rules it proposed waits; null when that is unread. */
  readonly asking: readonly string[] | null
  readonly named:
    import('./window-work-reading').WindowFact<ReturnType<SessionStore['workThatNames']>> | null
  readonly ledgers: readonly (readonly [
    string,
    import('./window-work-reading').WindowFact<{
      readonly routings: ReturnType<SessionStore['routedRequestsOf']>
      readonly raised: readonly (readonly [
        string,
        Pick<
          import('../../shared/question-contracts').RaisedQuestion,
          'piece' | 'raisedBy' | 'passedUpFrom'
        >,
      ])[]
    }>,
  ])[]
  readonly given: import('./window-work-reading').WindowFact<
    readonly import('../../shared/task-contracts').StateWork[]
  >
  readonly routedTo: ReturnType<SessionStore['whoRoutedToWhom']>
}
interface WindowFiles {
  readonly kind: 'files'
  readonly tree: ReturnType<SessionStore['filesKept']>
  readonly added: ReturnType<SessionStore['filesKept']>
  readonly roster: ReturnType<SessionStore['agentIdentities']>
}
/** Which of some requests are still open, and how much of the read could not be taken. */
interface WindowOpenRequests {
  readonly kind: 'open-requests'
  readonly open: readonly string[]
  readonly rowsUnread: number
  readonly ledgersSkipped: number
}
/** The worker never reads skill imports; main adds them after the reply. */
interface WindowActivity extends Omit<RecentActivityReading, 'skillImports'> {
  readonly kind: 'activity'
}
export type IncidentFact<T> = { readonly value: T } | null
export interface IncidentHistory {
  readonly roots: readonly (readonly [
    string,
    IncidentFact<ReturnType<SessionStore['rootLines']>>,
    IncidentFact<ReturnType<SessionStore['turnBlockRootLines']>>,
  ])[]
  readonly receipts: readonly (readonly [
    string,
    IncidentFact<ReturnType<SessionStore['reconciliationReceipts']>>,
  ])[]
  readonly recovery: IncidentFact<ReturnType<SessionStore['reconciliationRecovery']>>
  readonly newestTurn: ReturnType<SessionStore['theNewestTurn']>
  readonly driven: IncidentFact<ReturnType<SessionStore['reconciliationDrivenByTurn']>>
  readonly lastPerson: IncidentFact<ReturnType<SessionStore['whenAPersonLastWrote']>>
  readonly legacy: readonly (readonly [string, string, IncidentFact<boolean>])[]
  readonly states: readonly (readonly [
    string,
    ReturnType<SessionStore['piecesOwnedBy']>[number]['state'],
  ])[]
  readonly statesSkipped: readonly SkippedRow[]
}
export interface ReconciliationFoldReading {
  readonly sessionId: string
  /** Open pieces and work rows without their brief text. */
  readonly pieces: readonly Omit<ReturnType<SessionStore['openPiecesOf']>[number], 'brief'>[]
  readonly work: readonly Omit<ReturnType<SessionStore['reconciliationWork']>[number], 'brief'>[]
  readonly piecesSkipped: readonly SkippedRow[]
}
export interface IncidentReading extends ReconciliationFoldReading {
  readonly history: IncidentHistory
  readonly routes: ReturnType<SessionStore['routedRequestsOf']>
  readonly messages: ReturnType<SessionStore['messagesWaitingIn']>
  readonly stop: ReturnType<SessionStore['lastAskToStop']>
  readonly routesSkipped: readonly SkippedRow[]
  readonly messagesSkipped: readonly SkippedRow[]
  readonly stopSkipped: readonly SkippedRow[]
}
/**
 * One store read the host makes while it reconciles, made by the worker in the same snapshot:
 * `key` is the method and its arguments, `skipped` the rows it could not read, by conversation.
 */
export interface RecordedRead {
  readonly key: string
  readonly value: unknown
  readonly skipped: readonly (readonly [string, SkippedRow])[]
  /** In a reconciliation's reads, the ids it read; absent when it may have read anyone's rows. */
  readonly deps?: readonly string[]
}
/** The key a recorded read is stored and looked up under: the method and its arguments. */
export function recordedReadKey(parts: readonly unknown[]): string {
  return JSON.stringify(parts)
}
export interface WindowReconciliationFolds {
  readonly kind: 'reconciliation-folds'
  /** `deps`: the ids the holder's folds read; absent when they may have read anyone's rows. */
  readonly owners: readonly (ReconciliationFoldReading & { readonly deps?: readonly string[] })[]
  readonly reads?: readonly RecordedRead[]
}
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
interface WindowReconciliationOwners {
  readonly kind: 'reconciliation-owners'
  readonly owners: readonly string[]
}
export interface WindowIncidents {
  readonly kind: 'incidents'
  readonly routing: WindowRoutes
  readonly reported: readonly (readonly [string, IncidentFact<readonly string[]>])[]
  readonly owners: readonly IncidentReading[]
  /** Each asker's pieces, for the questions a person must answer. */
  readonly reads?: readonly RecordedRead[]
}
interface WindowForest extends ForestFirstRead {
  readonly kind: 'forest'
}
interface WindowForestNodes {
  readonly kind: 'forest-nodes'
  readonly nodes: ReturnType<SessionStore['forestNodesOf']>['nodes']
  readonly gone: readonly string[]
}
interface WindowCheckpoint {
  readonly kind: 'checkpoint'
  readonly rows: readonly CheckpointRow[]
}
export type WindowReadResult =
  | {
      readonly kind: 'target-history'
      readonly generation: number
      readonly position: z.infer<typeof targetPosition> | null
    }
  | WindowCheckpoint
  | WindowListingStates
  | WindowRoutes
  | WindowFiles
  | WindowOpenRequests
  | WindowActivity
  | WindowIncidents
  | WindowReconciliationFolds
  | WindowReconciliationOwners
  | WindowForest
  | WindowForestNodes
  | WindowPublication
  | WindowWorkGiven
  | WindowWorkGivenEdges
  | WindowWorkUnder
  | WindowPiecesGiven
  | WindowBoardGiven
  | WindowScheduleEvidence
  | WindowLinkState

const skipped = z.union([z.number().int().nonnegative().safe(), z.literal('the-whole-ledger')])
const recordedReads = z
  .array(
    z
      .object({
        key: z.string(),
        value: z.unknown(),
        skipped: z.array(z.tuple([z.string(), skipped])),
        deps: z.array(z.string()).optional(),
      })
      .strict(),
  )
  .optional()
/** The ids a small read's statements were bound to (card 1378). */
const readDeps = z.array(z.string()).optional()
const walk = z
  .object({
    walk: z.string(),
    rows: z.array(z.unknown()),
    ledgers: z.number().int().nonnegative(),
    rowsUnread: z.number().int().nonnegative(),
    ledgersSkipped: z.number().int().nonnegative().optional(),
  })
  .strict()
const ids = z.array(z.string().min(1))
const listingFacts = z
  .object({
    work: z
      .object({
        owners: z.array(z.unknown()),
        namesUnder: z.array(z.unknown()),
        raised: z.array(z.unknown()),
        instructionAskers: z.unknown(),
        queue: z.unknown(),
        routedTo: z.array(z.unknown()),
      })
      .strict()
      .optional(),
    routes: z.array(
      z
        .object({
          sessionId: z.string().min(1),
          requests: z.array(z.unknown()),
          skipped: z.array(skipped),
        })
        .strict(),
    ),
  })
  .strict()
const reconciliationFoldReading = z.object({
  sessionId: z.string().min(1),
  pieces: z.array(z.unknown()),
  work: z.array(z.unknown()),
  piecesSkipped: z.array(skipped),
})
export const windowReadResult = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('target-history'),
      generation: z.number().int().nonnegative().safe(),
      position: targetPosition.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('reconciliation-folds'),
      owners: z.array(
        reconciliationFoldReading.extend({ deps: z.array(z.string()).optional() }).strict(),
      ),
      reads: recordedReads,
    })
    .strict(),
  z
    .object({ kind: z.literal('reconciliation-owners'), owners: z.array(z.string().min(1)) })
    .strict(),
  z
    .object({
      kind: z.literal('publication'),
      states: z.unknown(),
      files: z.array(z.unknown()),
      failedFiles: z.array(z.string()),
      roster: z.array(z.unknown()).nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('forest'),
      listing: z
        .object({
          counts: z
            .object({
              active: z.number().int().nonnegative(),
              hour: z.number().int().nonnegative(),
              day: z.number().int().nonnegative(),
              week: z.number().int().nonnegative(),
              all: z.number().int().nonnegative(),
            })
            .strict()
            .nullable(),
          root: z.string().min(1).nullable(),
          total: z.number().int().nonnegative(),
          admitted: ids,
          context: ids,
          behind: ids,
        })
        .strict(),
      nodes: walk,
      unfolded: ids,
      heldByNoAgent: z.number().int().nonnegative(),
    })
    .strict(),
  z.object({ kind: z.literal('forest-nodes'), nodes: walk, gone: ids }).strict(),
  z
    .object({
      kind: z.literal('incidents'),
      routing: z.unknown(),
      reported: z.array(z.tuple([z.string(), z.unknown()])),
      reads: recordedReads,
      owners: z.array(
        reconciliationFoldReading
          .extend({
            history: z.unknown(),
            routes: z.array(z.unknown()),
            messages: z.array(z.unknown()),
            stop: z.unknown(),
            routesSkipped: z.array(skipped),
            messagesSkipped: z.array(skipped),
            stopSkipped: z.array(skipped),
          })
          .strict(),
      ),
    })
    .strict(),
  z
    .object({
      kind: z.literal('activity'),
      window: z
        .object({
          from: z.number().int().nonnegative().safe(),
          to: z.number().int().nonnegative().safe(),
        })
        .strict(),
      read: walk.omit({ rows: true }),
      capped: z.boolean(),
      lines: z
        .array(
          z
            .object({
              id: z.string(),
              at: z.number().int().nonnegative().safe(),
              what: z.enum(['finished', 'failed', 'started', 'stopped']),
              register: z.enum(['observed', 'claimed']),
              piece: z
                .object({ id: z.string(), label: z.string(), title: z.string().nullable() })
                .strict(),
              agent: z.string(),
              conversation: z.string().nullable(),
            })
            .strict(),
        )
        .max(RECENT_ACTIVITY_LINES),
    })
    .strict(),
  z
    .object({
      kind: z.literal('files'),
      tree: z.array(z.unknown()),
      added: z.array(z.unknown()),
      roster: z.array(z.unknown()),
    })
    .strict(),
  z
    .object({
      kind: z.literal('open-requests'),
      open: z.array(z.string()),
      rowsUnread: z.number().int().nonnegative().safe(),
      ledgersSkipped: z.number().int().nonnegative().safe(),
    })
    .strict(),
  listingFacts
    .extend({
      kind: z.literal('listing'),
      startedHereCounts: z.array(
        z.tuple([z.string().min(1), z.number().int().nonnegative().safe()]),
      ),
      cacheToken: z.string().optional(),
    })
    .strict(),
  listingFacts
    .extend({
      kind: z.literal('routes'),
      cacheToken: z.string().optional(),
      snapshot: z.string().optional(),
      questions: walk
        .extend({
          endings: z
            .array(
              z
                .object({
                  requestId: z.string(),
                  ending: z.enum(ENDED_UNANSWERED),
                  at: z.number(),
                })
                .strict(),
            )
            .optional(),
        })
        .strict(),
      decisions: walk,
    })
    .strict(),
  z
    .object({
      kind: z.literal('link-state'),
      asking: z.array(z.string()).nullable(),
      named: z.unknown(),
      ledgers: z.array(z.tuple([z.string(), z.unknown()])),
      given: z.unknown(),
      routedTo: z.array(z.object({ asker: z.string(), parent: z.string() }).strict()),
    })
    .strict(),
  z.object({ kind: z.literal('work-given'), work: walk, deps: readDeps }).strict(),
  z.object({ kind: z.literal('work-given-edges'), work: walk, deps: readDeps }).strict(),
  z
    .object({
      kind: z.literal('work-under'),
      level: z
        .object({
          rows: z.array(z.unknown()).max(WORK_UNDER_PAGE),
          next: z.number().int().positive().nullable(),
          open: z.number().int().nonnegative(),
          ended: z.number().int().nonnegative(),
          unread: z.number().int().nonnegative(),
          root: z
            .object({ piece: z.string(), label: z.string(), title: z.string().nullable() })
            .strict()
            .nullable()
            .optional(),
        })
        .strict(),
      deps: readDeps,
    })
    .strict(),
  z.object({ kind: z.literal('pieces-given'), pieces: z.unknown() }).strict(),
  z.object({ kind: z.literal('board-given'), given: z.unknown() }).strict(),
  z
    .object({
      kind: z.literal('schedule-evidence'),
      rows: z.array(
        z
          .object({
            ordinal: z.number().int().safe(),
            at: z.number().safe(),
            rowType: z.string(),
            payload: z.unknown(),
          })
          .strict(),
      ),
      cut: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('checkpoint'),
      rows: z.array(checkpointRow),
    })
    .strict(),
])

export interface WindowStoreReader {
  read(query: WindowReadQuery, signal?: AbortSignal): Promise<WindowReadResult>
  close(): Promise<void>
}

/**
 * What a read folded whole, sent on its debug end mark: how many folds, their total time in ms,
 * and the three longest by fold kind and conversation id.
 */
export const wholeFoldsMade = z
  .object({
    folds: z.number().int().positive().safe(),
    ms: z.number().int().nonnegative().safe(),
    top: z.array(z.tuple([z.string(), z.string(), z.number().int().nonnegative().safe()])).max(3),
  })
  .strict()
export type WholeFoldsMade = z.infer<typeof wholeFoldsMade>

/** The reader thread's own processor time for one read, in microseconds, on its debug end mark. */
export const threadCpuUsed = z.object({ user: z.number(), system: z.number() }).strict()
