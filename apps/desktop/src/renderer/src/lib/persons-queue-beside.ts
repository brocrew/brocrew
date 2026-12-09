import type { LedgerWalk } from '../../../shared/question-contracts'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import { clockTime } from '../../../shared/clock'
import { stalledWorkKey, stalledWorkSaid } from '../../../shared/stalled-work'
import { unreadSays } from './rows-unread'
import type { StalledWork } from '../../../shared/stalled-work'
import { waitingOnWhoWroteKey, type WaitingOnWhoWrote } from '../../../shared/waiting-on-who-wrote'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import { providerConditions } from '../../../shared/provider-limit'
import type { ProviderCondition, ProviderLimitSeen } from '../../../shared/provider-limit'
import type { LimitsDisplayState } from './limits-display'
import { agoWords } from './clock'
import { OPEN_THE_CONVERSATION } from './taking-over'

/**
 * Provider limits, drawn beside the queue's rows, not as a PersonsQueueKind: nobody can act
 * on a limit, so it has no card and no control, and it is not counted (cornerHead adds no walls).
 */
export interface ProviderLimitsView {
  readonly display?: LimitsDisplayState
  /**
   * One per provider (providerConditions groups the records); the order comes from the
   * main-side fold (foldProviderLimits), which puts stopped first.
   */
  readonly walls: readonly ProviderCondition[]
  /**
   * The limits read did not answer, or could not read everything, so the band may be short.
   * Kept apart from PersonsQueueView.stale so a failed read does not change the queue's heading.
   */
  readonly unread: boolean
}

/**
 * Without `display`: `null` until a look has landed. A failed look before any landed gives a
 * band with no walls and `unread` set, so it does not read as an all-clear.
 */
export function providerLimitsView(
  limitsForAPerson: LedgerWalk<ProviderLimitSeen> | null,
  lastLookAnswered: boolean,
  now: number,
  display?: LimitsDisplayState,
): ProviderLimitsView | null {
  if (display !== undefined) {
    const reading = display.reading
    return {
      display,
      walls: reading === null ? [] : providerConditions(reading.walked.rows, reading.evaluatedAt),
      unread:
        display.status !== 'ready' ||
        reading === null ||
        reading.walked.walk === 'no-ledger' ||
        reading.walked.rowsUnread > 0 ||
        (reading.walked.ledgersSkipped ?? 0) > 0,
    }
  }
  if (limitsForAPerson === null) return lastLookAnswered ? null : { walls: [], unread: true }
  return { walls: providerConditions(limitsForAPerson.rows, now), unread: !lastLookAnswered }
}

/** One stalled piece whose giver was not told, as the band draws it. */
export interface StalledWorkRow {
  readonly key: string
  /** The holder's conversation, not the giver's: the button opens the work. */
  readonly sessionId: string
  readonly says: string
  readonly said: string
  readonly what: string
  readonly since: string | null
  /** When it stopped, epoch ms, or `null` when nothing recorded it. */
  readonly at: number | null
  /** Whether this window already runs the holder's conversation. */
  readonly held: boolean
  readonly action: string
}

/**
 * Stalled work whose giver was not told, drawn beside the queue's rows, not as a
 * PersonsQueueKind: there is no answer to send. The button only opens the holder's
 * conversation; it does not clear the row.
 */
export interface StalledWorkView {
  /**
   * Ordered main-side by stall time. Pieces a person gave are left out there
   * (aStallItsGiverCanBeToldOf).
   */
  readonly rows: readonly StalledWorkRow[]
  /**
   * The stall read did not answer, so the band may be short. Kept off PersonsQueueView.stale
   * for the reason given on ProviderLimitsView.unread.
   */
  readonly unread: boolean
  /**
   * The walk answered but could not read some rows or records (unreadSays). null when there is
   * nothing to say; absent when nothing looked.
   */
  readonly short?: string | null
}

/**
 * Rows come from the read of stalls their giver was not told about, which is why the lead
 * says so.
 */
export function stalledWorkLead(work: StalledWork): string {
  return `${work.label} with ${work.ownerName} has stalled. ${work.giverName} wasn’t told.`
}

/**
 * `null` until a look has landed. A failed look before any landed gives an empty band with
 * `unread` set, so it does not read as an all-clear.
 */
export function stalledWorkView(
  stalledWorkForAPerson: LedgerWalk<StalledWork> | null,
  lastLookAnswered: boolean,
  now: number,
  held: ReadonlySet<string>,
): StalledWorkView | null {
  if (stalledWorkForAPerson === null) return lastLookAnswered ? null : { rows: [], unread: true }
  return {
    rows: stalledWorkForAPerson.rows.map((work) => ({
      key: stalledWorkKey(work),
      sessionId: work.owner,
      says: stalledWorkLead(work),
      said: stalledWorkSaid(work),
      what: work.title,
      since: work.stalledAt === null ? null : agoWords(work.stalledAt, now),
      at: work.stalledAt,
      held: held.has(work.owner),
      action: OPEN_THE_CONVERSATION,
    })),
    unread: !lastLookAnswered,
    short: unreadSays(stalledWorkForAPerson.rowsUnread, stalledWorkForAPerson.ledgersSkipped),
  }
}

/** One agent's ask to set an identity's rules, as Waiting on you and the overlay corner draw it. */
export interface InstructionAskRow {
  /** ⛔ The ask's own id — the list keys on it, and `decideInstruction` takes it. */
  readonly askId: string
  /** The agent that asked, NAMED over the roster. */
  readonly askedBy: string
  /** The identity whose rules it asked to set, NAMED over the roster. */
  readonly about: string
  /** The agent's own reason: an unchecked claim, drawn as one. */
  readonly why: string
  /** The rules it asked for, whole. */
  readonly text: string
  /** When it was asked, epoch ms. Waiting on you orders by it. */
  readonly at: number
  /** The conversation that asked, which its card opens. */
  readonly sessionId: string
}

/**
 * Instruction asks, beside the queue's rows, not as a PersonsQueueKind: an ask is decided on
 * its row (decideInstruction). A person owes it, so it is counted with the rows (cornerHead).
 */
export interface InstructionAsksView {
  /** Every ask nobody has answered, in the host's order. */
  readonly rows: readonly InstructionAskRow[]
  /** ⛔ **No look for asks has answered yet** — {@link PersonsQueueView.partial}'s fact, for this list. */
  readonly partial: boolean
  /**
   * ⛔ **The most recent look for asks did not answer**, so what is drawn is the one before —
   * {@link PersonsQueueView.stale}'s fact, for this list.
   */
  readonly stale: boolean
}

/**
 * `null` until a look has landed. A failed look before any landed gives an empty list, so it
 * does not read as an all-clear.
 */
export function instructionAsksView(
  instructionAsksForAPerson: readonly InstructionAskWaiting[] | null,
  lastLookAnswered: boolean,
  nameOf: (slug: string) => string,
): InstructionAsksView | null {
  if (instructionAsksForAPerson === null && lastLookAnswered) return null
  return {
    rows: (instructionAsksForAPerson ?? []).map((one) => ({
      askId: one.asked.askId,
      askedBy: nameOf(one.asked.proposedBy),
      about: nameOf(one.asked.about),
      why: one.asked.why,
      text: one.asked.text,
      at: one.at,
      sessionId: one.conversation,
    })),
    partial: instructionAsksForAPerson === null,
    stale: !lastLookAnswered,
  }
}

/** One piece whose agent answered a person, as Waiting on you and the overlay corner draw it. */
export interface WaitingOnWhoWroteRow {
  readonly key: string
  /**
   * ⛔ **The conversation HOLDING the work, which is where the button goes** — the one the person
   * wrote to, and the one their next words go to.
   */
  readonly sessionId: string
  /** What the agent holding it is called — named main-side (`WaitingOnWhoWrote.ownerName`). */
  readonly agent: string
  /** The piece's label, the one a person says out loud. */
  readonly label: string
  /** ⚑ **The piece's title, whole**, so a person can tell two rows apart without opening either. */
  readonly what: string
  readonly since: string
  /** When its turn answered the person, epoch ms. Waiting on you orders by it. */
  readonly at: number
  /** Whether this window already runs the holder's conversation. */
  readonly held: boolean
  readonly action: string
}

/**
 * Work whose agent answered a person, beside the queue's rows, not as a PersonsQueueKind. The
 * person owes the next words, so it is counted with the rows (cornerHead). The button only
 * opens the conversation.
 */
export interface WaitingOnWhoWroteView {
  readonly rows: readonly WaitingOnWhoWroteRow[]
  /**
   * 🔴 **The most recent look for this work did not answer, so the list may be short** —
   * {@link StalledWorkView.unread}'s fact, for this list.
   */
  readonly unread: boolean
  /**
   * 🔴 **The walk answered, and could not read some of its rows** — {@link StalledWorkView.short}'s
   * sentence, for this list; `null` when there is nothing to say. ⚑ Absent where nothing looked.
   */
  readonly short?: string | null
}

/**
 * `null` until a look has landed. A failed look before any landed gives an empty list, so it
 * does not read as an all-clear.
 */
export function waitingOnWhoWroteView(
  walked: LedgerWalk<WaitingOnWhoWrote> | null,
  lastLookAnswered: boolean,
  now: number,
  held: ReadonlySet<string>,
): WaitingOnWhoWroteView | null {
  if (walked === null) return lastLookAnswered ? null : { rows: [], unread: true }
  return {
    unread: !lastLookAnswered,
    short: unreadSays(walked.rowsUnread, walked.ledgersSkipped),
    rows: walked.rows.map((one) => ({
      key: waitingOnWhoWroteKey(one),
      sessionId: one.owner,
      agent: one.ownerName,
      label: one.label,
      what: one.title,
      since: agoWords(one.answeredAt, now),
      at: one.answeredAt,
      held: held.has(one.owner),
      action: OPEN_THE_CONVERSATION,
    })),
  }
}

/** The press that opens a stopped piece's holder; the one that takes it back is `TAKE_BACK`. */
export const LOOK = 'Look'

/**
 * A piece whose holder stopped with it open and whose giver was told, as Waiting on you draws
 * it. A person can take it back from here.
 */
export interface StoppedWorkRow {
  /** The piece's id. */
  readonly key: string
  /** The holder's conversation, where Look goes. */
  readonly sessionId: string
  /** The piece and its holder: `W6.4.1 with Quinn`. */
  readonly who: string
  /** The piece's label, which Take back names. */
  readonly label: string
  /** The piece's title, whole. */
  readonly what: string
  readonly says: string
  /** When it stopped, epoch ms: a later stop of the same piece is another row. */
  readonly at: number
}

/** The stopped pieces, with the stalled band's two holes. */
export interface StoppedWorkView {
  readonly rows: readonly StoppedWorkRow[]
  /** The most recent look did not answer, so the list may be short. */
  readonly unread: boolean
  /** The look answered and could not read some rows; `null` when there is nothing to say. */
  readonly short?: string | null
}

/**
 * The untold and told reads can list one piece in both. The newer stop wins; on a tie, or an
 * unknown stall time, the told one.
 */
export function eachStopOnce(
  stalls: LedgerWalk<StalledWork> | null,
  stops: LedgerWalk<StoppedWorkForAPerson> | null,
): {
  readonly stalls: LedgerWalk<StalledWork> | null
  readonly stops: LedgerWalk<StoppedWorkForAPerson> | null
} {
  if (stalls === null || stops === null) return { stalls, stops }
  const stoppedAt = new Map(stops.rows.map((one) => [one.piece, one.at]))
  const stalledAt = new Map(stalls.rows.map((one) => [one.piece, one.stalledAt]))
  return {
    stalls: {
      ...stalls,
      rows: stalls.rows.filter((one) => {
        const told = stoppedAt.get(one.piece)
        return told === undefined || (one.stalledAt !== null && one.stalledAt > told)
      }),
    },
    stops: {
      ...stops,
      rows: stops.rows.filter((one) => {
        const untold = stalledAt.get(one.piece)
        return untold === undefined || untold === null || untold <= one.at
      }),
    },
  }
}

/** One stop of one piece: a piece can stop again after an earlier stop's hand-back. */
export function stopKey(row: StoppedWorkRow): string {
  return `${row.key}@${String(row.at)}`
}

/** Its one derivation: `null` is nobody has looked yet, not that nothing has stopped. */
export function stoppedWorkView(
  walked: LedgerWalk<StoppedWorkForAPerson> | null,
  lastLookAnswered: boolean,
): StoppedWorkView | null {
  if (walked === null) return lastLookAnswered ? null : { rows: [], unread: true }
  return {
    rows: walked.rows.map((one) => ({
      key: one.piece,
      sessionId: one.holder,
      who: `${one.label} with ${one.holderName}`,
      label: one.label,
      what: one.title,
      says: `stopped at ${clockTime(one.at)}. Look, or take it back for ${one.giverName || 'its giver'}.`,
      at: one.at,
    })),
    unread: !lastLookAnswered,
    short: unreadSays(walked.rowsUnread, walked.ledgersSkipped),
  }
}

/** One agent's request to register an MCP server, as the person reads it on its card. */
export interface McpServerRequestRow {
  /** The request's own id: the list keys on it, and `decideMcpServerRequest` takes it. */
  readonly requestId: string
  /** The agent that asked, named over the roster. */
  readonly askedBy: string
  /** What the asking conversation is called. */
  readonly askerCalled: string
  /** The server's name, as it would be registered. */
  readonly name: string
  readonly url: string
  /** What the agent says the server can read and do: its claim, drawn as one. */
  readonly reaches: string
  /** `null` when every agent would get it; else the agents, named over the roster. */
  readonly only: readonly string[] | null
  /** Whether approving reopens the asking conversation: its own profile would get the server. */
  readonly reopensTheAsker: boolean
  /** When it was asked, epoch ms. Waiting on you orders by it. */
  readonly at: number
  /** The conversation that asked, which its card opens. */
  readonly sessionId: string
}

/**
 * The agents' requests to register an MCP server, carried beside the queue's rows like the
 * instruction asks and for their reason: a request has no card in a conversation, and it is decided
 * on its row. It is owed by a person, so it is counted wherever what needs you is counted.
 */
export interface McpServerRequestsView {
  /** Every request nobody has decided, in the host's order. */
  readonly rows: readonly McpServerRequestRow[]
  /** No look for requests has answered yet. */
  readonly partial: boolean
  /** The most recent look for requests did not answer, so what is drawn is the one before. */
  readonly stale: boolean
}

/** The requests' one derivation. `null` is nobody has looked yet, not no agent is asking. */
export function mcpServerRequestsView(
  walked: readonly McpServerRequestForAPerson[] | null,
  lastLookAnswered: boolean,
  nameOf: (slug: string) => string,
): McpServerRequestsView | null {
  if (walked === null && lastLookAnswered) return null
  return {
    rows: (walked ?? []).map(({ requested, askerCalled, at, conversation }) => {
      const agents = requested.whoGetsIt === 'everyone' ? null : (requested.agents ?? [])
      return {
        requestId: requested.requestId,
        askedBy: nameOf(requested.requestedBy),
        askerCalled,
        name: requested.name,
        url: requested.url,
        reaches: requested.reaches,
        only: agents === null ? null : agents.map(nameOf),
        reopensTheAsker: agents === null || agents.includes(requested.requestedBy),
        at,
        sessionId: conversation,
      }
    }),
    partial: walked === null,
    stale: !lastLookAnswered,
  }
}
