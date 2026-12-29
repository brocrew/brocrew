import type { Provider } from '@brobot2/shared'
import type { ContextReading } from '@brobot2/runtime'
import type { WorkerBindingReading } from '../../shared/worker-reading'
import type { AgentState } from '../../shared/agent-state-contracts'
import type { WorkThatNamesIt } from '../../shared/piece-called'
import type { AskToStop, LastEndedTurn } from '../../shared/how-work-stopped'
import type { TaskState } from '../../shared/task-contracts'
import type { ModelAndEffort } from '../../shared/model-choice-contracts'
import type { SessionStore, RecordedSession } from '../db/session-store'
import { agentIdentityRowId } from '../../shared/identity'
import { z } from 'zod'

/** Page size of the conversation directory, most recently active first. */
export const CONVERSATIONS_LISTED = 50

/**
 * A union so a name exists only where a profile does: agentName(null, ...) falls back
 * to the default profile and would name a conversation that has none.
 */
export type WhoseConversation =
  | {
      readonly is: 'an-identity-this-app-holds'
      readonly profile: string
      /** From agentName, so a screen and a tool answer give one name. */
      readonly name: string
    }
  | {
      readonly is: 'an-identity-this-app-cannot-name'
    }

const directoryPlace = z.object({ at: z.number().finite(), id: z.string() })
const directoryPoint = directoryPlace.extend({
  /** From when conversations that became active are listed again; an older cursor has none. */
  since: z.number().finite().optional(),
  /** Where listing those got to, when a page could not hold them all. */
  caughtUpTo: directoryPlace.optional(),
  /** The newest conversation that listing took, and when it began. */
  top: directoryPlace.optional(),
  began: z.number().finite().optional(),
  /** Set when looking again after such a listing: only conversations above it are listed. */
  above: directoryPlace.optional(),
})
const directoryCursor = z.object({ filter: z.string(), after: directoryPoint })
type DirectoryPlace = z.infer<typeof directoryPlace>
type DirectoryPoint = z.infer<typeof directoryPoint>

export interface DirectoryPageInput {
  readonly profile?: string
  readonly from?: string
  readonly to?: string
  readonly after?: DirectoryPoint
  /** How many a page holds, at most and when left out CONVERSATIONS_LISTED. Not a filter: a cursor goes with any. */
  readonly limit?: number
}

function directoryFilter(input: DirectoryPageInput, archived: boolean): string {
  return JSON.stringify([archived, input.profile, input.from, input.to])
}

export function readDirectoryCursor(
  value: string,
  input: DirectoryPageInput,
  archived: boolean,
): DirectoryPoint | null {
  try {
    const cursor = directoryCursor.parse(JSON.parse(Buffer.from(value, 'base64url').toString()))
    return cursor.filter === directoryFilter(input, archived) ? cursor.after : null
  } catch {
    return null
  }
}

function nextDirectoryPage(
  after: DirectoryPoint,
  input: DirectoryPageInput,
  archived: boolean,
): string {
  return Buffer.from(JSON.stringify({ filter: directoryFilter(input, archived), after })).toString(
    'base64url',
  )
}

interface DirectoryContinuation {
  readonly notListed: number | null
  readonly next?: string
}

/** A card on a later page that was active since the page before it was read. */
export type ListedCard = AgentCard & { readonly newlyActive?: true }

export interface AgentsListed extends DirectoryContinuation {
  readonly agents: readonly ListedCard[]
}

export interface ArchivedListed extends DirectoryContinuation {
  readonly archived: readonly { readonly card: ListedCard; readonly archivedAt: number }[]
  readonly readAt: number
}

export interface PieceOnTheCard {
  readonly piece: string
  readonly label: string
  readonly title: string | null
  /** `null` for the root: its state is the conversation's, which is the card's. */
  readonly state: TaskState | null
}

export interface StoppedOnAPerson {
  /** What it asks, as a noun phrase: *its request to use Bash (npm test)*. */
  readonly asks: string
  /** When it was asked, epoch ms. */
  readonly since: number
  /** When this was read, epoch ms — what {@link since} is said against. */
  readonly readAt: number
}

export interface AgentCard {
  readonly worker?: WorkerBindingReading
  /** The session id. Tools also accept any of its task labels. */
  readonly agent: string
  readonly whose: WhoseConversation
  readonly provider: Provider | null
  readonly lastActiveAt?: number | null
  /**
   * The latest context reading, with its window, share and provenance when available.
   * `null` when there is no current reading.
   */
  readonly context?: {
    readonly used: number
    readonly window: number | null
    readonly percentUsed: number | null
    readonly windowSource?: Extract<ContextReading, { kind: 'proportional' }>['windowSource']
  } | null
  readonly state: AgentState
  readonly stoppedOnAPerson: StoppedOnAPerson | null
  /** Like parent, but set at reservation, so a spawn still launching has one already. */
  readonly spawnedBy: string | null
  /** The recorded parent, which survives a restart. */
  readonly parent: string | null
  readonly named: WorkThatNamesIt | null
  /** What to call parent (theStarterCalled); null with no parent. */
  readonly parentCalled: string | null
  /** Its root first, with state null, then its open pieces only; list_tasks has every piece. */
  readonly pieces: readonly PieceOnTheCard[]
  /**
   * How many tasks wait in its queue, for a service's conversation: a count, or `null` when its
   * queue could not be read. Absent for any other conversation.
   */
  readonly queued?: number | null
  /** How the last closed turn stopped, who asked, and when. */
  readonly lastEndedTurn: LastEndedTurn | null
  /**
   * The newest ask to stop it, including one made while no turn ran, which lastEndedTurn
   * cannot show. AskToStop.turn says where the ask landed.
   */
  readonly lastAskToStop: AskToStop | null
  /**
   * selected is the pair it is set to run; reported is what its provider last reported,
   * null until it has. reported.effort stays null unless the provider reported one.
   */
  readonly runsOn: {
    readonly selected: ModelAndEffort | null
    readonly reported: { readonly model: string; readonly effort: string | null } | null
  }
  /**
   * Ledger rows this card's reads skipped as unreadable: a count, not a cause.
   * Above 0, a field read from the ledger may be older than the truth.
   */
  readonly rowsUnread: number
  /** How many ledgers this card's reads could not read at all. */
  readonly ledgersSkipped: number
}

interface DirectoryReads {
  readonly store: Pick<SessionStore, 'recordedPage' | 'recordedOne'>
  readonly slots: Iterable<{ readonly id: string; readonly profileId: string | null }>
  readonly now: number
  visible(row: RecordedSession): boolean
  archivedAt(id: string): number | null
  /** A listed conversation, by the id its card will carry, or null when it has no card. */
  card(id: string): { readonly agent: string } | null
}

export function conversationDirectoryPage(
  input: DirectoryPageInput,
  archived: boolean,
  reads: DirectoryReads,
) {
  const scanLimit = CONVERSATIONS_LISTED * 4
  const from = input.from === undefined ? Number.MIN_SAFE_INTEGER : Date.parse(input.from)
  const to = input.to === undefined ? Number.MAX_SAFE_INTEGER : Date.parse(input.to) + 86_399_999
  const identity = input.profile === undefined ? null : agentIdentityRowId(input.profile)
  const now = reads.now
  const scan = (start: number, after: DirectoryPlace | null, notBelow?: DirectoryPlace) => {
    const records = reads.store.recordedPage({
      identity,
      from: start,
      to,
      after,
      notBelow: notBelow ?? null,
      limit: scanLimit + 1,
    })
    const examined = records.slice(0, scanLimit).map((row) => ({
      id: row.sessionId,
      at: row.updatedAt,
      visible: reads.visible(row),
    }))
    return { examined, unexamined: records.length > scanLimit }
  }
  const listable = <Row extends { id: string; visible: boolean }>(rows: readonly Row[]) =>
    rows.flatMap((row) => {
      if (!row.visible) return []
      const archivedAt = reads.archivedAt(row.id)
      return archived === (archivedAt !== null) ? [{ ...row, archivedAt }] : []
    })
  const after = input.after
  const ordinary = scan(from, after ?? null)
  const reserved =
    after !== undefined || now < from || now > to
      ? []
      : Array.from(reads.slots).flatMap((slot) =>
          (input.profile === undefined || slot.profileId === input.profile) &&
          reads.store.recordedOne(slot.id) === null
            ? [{ id: slot.id, at: now, visible: true }]
            : [],
        )
  const ordered = [...ordinary.examined, ...reserved].sort(
    (left, right) => right.at - left.at || (left.id < right.id ? 1 : left.id === right.id ? 0 : -1),
  )
  // A conversation below the position that became active since the page before is above it now,
  // where this read would never reach: list it again, marked, ahead of the rest.
  // Only what is at or above the ordinary page's position, or above the newest conversation a
  // long listing took: the reads are apart, ties included, and a scan of rows that all share one
  // time still moves on.
  const caughtUp =
    after?.since === undefined
      ? null
      : scan(Math.max(from, after.since), after.caughtUpTo ?? null, after.above ?? after)
  const top = after?.above
  const listedAgain = listable(
    (caughtUp?.examined ?? []).filter(
      (row) => top === undefined || row.id !== top.id || row.at !== top.at,
    ),
  ).map((row) => ({
    ...row,
    newlyActive: true as const,
  }))
  const rest = listable(ordered).map((row) => ({ ...row, newlyActive: false as const }))
  const page = [...listedAgain, ...rest].slice(0, input.limit ?? CONVERSATIONS_LISTED)
  const rows = page.flatMap(({ id, archivedAt, newlyActive }) => {
    const card = reads.card(id)
    return card === null
      ? []
      : [{ card: newlyActive ? { ...card, newlyActive } : card, archivedAt }]
  })
  const again = page.filter((row) => row.newlyActive)
  const moreAgain = listedAgain.length > again.length || (caughtUp?.unexamined ?? false)
  const moreRest = rest.length - (page.length - again.length)
  const through =
    moreRest > 0
      ? (page.filter((row) => !row.newlyActive).at(-1) ?? after)
      : (ordinary.examined.at(-1) ?? after)
  const placeOf = (row: { at: number; id: string } | undefined) =>
    row === undefined ? undefined : { at: row.at, id: row.id }
  // Once a long listing is done, what became active since it began is new: from its start, ties
  // included, unless what it took is stamped ahead of that, or this was already such a look
  // (then only what is above it is new, else the same rows would be listed again for ever).
  const lookingAgainFrom =
    after?.top === undefined
      ? undefined
      : after.above !== undefined || after.top.at > (after.began ?? now)
        ? after.top
        : { at: after.began ?? now, id: '' }
  // Past what it has taken, or past everything it scanned once it has taken all that qualifies.
  const listing = moreAgain
    ? {
        since: after!.since,
        caughtUpTo: placeOf(
          listedAgain.length > again.length ? again.at(-1) : caughtUp!.examined.at(-1),
        ),
        top: after!.top ?? placeOf(caughtUp!.examined[0]),
        began: after!.began ?? now,
        above: after!.above,
      }
    : { since: lookingAgainFrom?.at ?? now, above: lookingAgainFrom }
  const more = ordinary.unexamined || moreRest > 0
  // Having listed a long run, look once more at what became active while it was being listed.
  const lookAgain = moreAgain || after?.top !== undefined
  return {
    rows,
    notListed: ordinary.unexamined || lookAgain ? null : moreRest,
    ...(through === undefined || (!more && !lookAgain)
      ? {}
      : {
          next: nextDirectoryPage({ at: through.at, id: through.id, ...listing }, input, archived),
        }),
  }
}
