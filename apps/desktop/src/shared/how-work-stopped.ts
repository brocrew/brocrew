import type { PersistedEventInfo } from './conversation-events'

import {
  WHO_DID_IT,
  WHO_DID_IT_SAYS,
  type ActedBy,
  type StopAsker,
  type WhoStoppedIt,
} from './who-did-it'

/**
 * Reads one turn's ledger rows to tell a stop from a fault. Who asked is a neighbouring row
 * (work_interrupted, or a user_decision cancel), not a field of the turn row. It deliberately does
 * not read user_command, which is not written for commanded (agent-driven) gestures, nor status,
 * which belongs to the session and carries no turn.
 */

/**
 * it-was-stopped-and-it-faulted: a fatal error on a turn already asked to stop writes interrupted
 * plus an error row, and both facts are reported. nothing-has-said means no terminal row was seen,
 * not that the turn never ended.
 */
export const HOW_WORK_STOPPED = [
  'it-finished',
  'it-was-stopped',
  'the-provider-faulted',
  'it-was-stopped-and-it-faulted',
  'nothing-has-said',
] as const

export type HowWorkStopped = (typeof HOW_WORK_STOPPED)[number]

export type { WhoStoppedIt } from './who-did-it'

export const WHO_STOPPED_IT: readonly WhoStoppedIt[] = WHO_DID_IT.filter(
  (who): who is WhoStoppedIt => who !== 'the-app-itself',
)

/**
 * Who answered a permission with cancel, or null. Shared by howWorkStopped, derivePieces (tasks.ts)
 * and the session store's last-ask read. Callers assign the result even when it is null, so an
 * unnamed cancel clears an earlier ask (the last ask wins). Re-checks values the type promises
 * because persisted payloads are cast, not parsed.
 */
export function whoCancelledIt(by: ActedBy | undefined): Pick<AskToStop, 'by' | 'asker'> | null {
  if (by === undefined) return null
  // A replayed row may lack the agent id the type promises.
  if (by.who === 'an-agent') {
    return { by: 'an-agent', asker: typeof by.agent === 'string' ? by.agent : null }
  }
  // the-app-itself never asks work to stop (see WhoStoppedIt); a word from another build's
  // vocabulary is dropped rather than printed.
  if (by.who === 'the-app-itself') return null
  if (!(WHO_STOPPED_IT as readonly string[]).includes(by.who)) return null
  return { by: by.who, asker: null }
}

/** One turn's ending, as the ledger can state it. */
export interface StopReading {
  /** What happened to the work. Never says who. */
  readonly how: HowWorkStopped
  /**
   * null beside it-was-stopped is reachable: closing a conversation mid-turn stops it without
   * writing an ask.
   */
  readonly who: WhoStoppedIt | null
  /** The conversation that asked — present only when {@link who} is `an-agent`. */
  readonly asker: string | null
}

/** The reading of a turn this app holds no terminal for. */
const NOTHING_HAS_SAID: StopReading = { how: 'nothing-has-said', who: null, asker: null }

/**
 * Takes one turn's rows only; the caller narrows by turn_id. Any error row but this app's own marks
 * a fault, fatal or not, because a recoverable failure emits error{fatal:false} before turn failed.
 * The last ask wins.
 */
export function howWorkStopped(entries: readonly PersistedEventInfo[]): StopReading {
  let asked: StopReading['who'] = null
  let asker: string | null = null
  let faulted = false
  let ended: 'completed' | 'failed' | 'interrupted' | null = null
  for (const entry of entries) {
    const event = entry.event
    if (event.type === 'work_interrupted') {
      asked = event.by
      // Reset on every ask so a later person's ask does not keep the agent's name.
      asker = event.by === 'an-agent' ? (event.agent ?? null) : null
      continue
    }
    if (event.type === 'user_decision') {
      // Only cancel asks the turn to stop. Assigned even when it names nobody, so it clears an
      // earlier ask.
      if (event.outcome !== 'cancel') continue
      // An MCP elicitation's cancel stops no turn, so it is not an ask.
      if (event.stopsNothing === true) continue
      const cancelled = whoCancelledIt(event.by)
      asked = cancelled?.by ?? null
      asker = cancelled?.asker ?? null
      continue
    }
    if (event.type === 'error') {
      if (event.wordOf !== 'this-app') faulted = true
      continue
    }
    if (event.type === 'turn') ended = event.state
  }
  if (ended === null) return NOTHING_HAS_SAID
  const how: HowWorkStopped =
    ended === 'interrupted'
      ? faulted
        ? 'it-was-stopped-and-it-faulted'
        : 'it-was-stopped'
      : ended === 'failed'
        ? 'the-provider-faulted'
        : // `completed` with an error row is still a finish: the error was a recoverable one
          // earlier in the turn.
          'it-finished'
  return { how, who: asked, asker }
}

/**
 * Say asked, never stopped: a provider can finish the turn anyway, and Codex's interrupt may never
 * be answered. It is a clause so each surface supplies its own subject.
 */
export const ASKED_TO_STOP = 'asked to stop'

/**
 * For a sentence addressed to the agent that asked for the stop itself, instead of naming it to
 * itself; stoppedBy stays third person.
 */
export const YOU_ASKED_IT_TO_STOP = 'you asked it to stop'

/**
 * The one phrasing of who asked, used by every surface. Third person, since a transcript is read by
 * others; an agent reader that asked itself gets YOU_ASKED_IT_TO_STOP instead. agent is a display
 * name, or null, never the sess_ id.
 */
export function stoppedBy(by: WhoStoppedIt, agent: string | null): string {
  return by === 'an-agent' ? (agent ?? WHO_DID_IT_SAYS['an-agent']) : WHO_DID_IT_SAYS[by]
}

/**
 * Which turn an ask to stop landed on. An ask belongs to the conversation, and its row has no
 * turn_id when nothing was running, so turn-narrowed readers miss it. a-turn-that-is-running-now is
 * real, not a race: the row is written before the provider is asked, and Codex may never answer.
 */
export const WHERE_AN_ASK_LANDED = [
  'the-turn-that-ended-last',
  'a-turn-that-ended-earlier',
  'a-turn-that-is-running-now',
  'no-turn-was-running',
] as const

export type WhereAnAskLanded = (typeof WHERE_AN_ASK_LANDED)[number]

/**
 * The conversation's last ask to stop, separate from StopReading.who, which is per turn. Even when
 * it landed on the last ended turn, that turn's ending is its own fact, so it can read it-finished
 * beside this ask.
 */
export interface AskToStop extends StopAsker {
  /** Epoch ms of the row. */
  readonly at: number
  /** The row's place in the conversation's record. */
  readonly ordinal: number
  /** Which turn it landed on — see {@link WHERE_AN_ASK_LANDED}. */
  readonly turn: WhereAnAskLanded
  /** The reason supplied with an explicit stop. */
  readonly reason?: string
}

/**
 * Which asks to stop a read takes, all of them without one: a stop's own rows, not a cancelled card;
 * or those that hold back what waits in the conversation: not a Stop now or Emergency stop, and not a
 * Stop and send.
 */
export type StopsRead = 'work_interrupted' | 'of-it-alone'

/**
 * The last closed turn, never the running one; since says whether a newer turn is running, so a
 * past ending is not read as the current state.
 */
export interface LastEndedTurn extends StopReading {
  /** turn.closed_at. Set even for nothing-has-said, since a turn can close without any event. */
  readonly endedAt: number
  /** Epoch ms the turn opened (turn.opened_at). */
  readonly startedAt: number
  /**
   * Set when the provider opened the turn itself (a provider_turn, e.g. Claude waking after a
   * background task); absent when a message began it.
   */
  readonly startedByItsProvider?: true
  /** Only an open turn can come after the last closed one, so these two answers are exhaustive. */
  readonly since: 'nothing-has-started-since' | 'a-turn-is-running-now'
}

/**
 * ', by <who>' to append to a sentence that reports an ask, or '' when there is none. Callers pass
 * the asker's display name, never its session id; the type cannot tell the two apart.
 */
export function askedByClause(ask: Pick<AskToStop, 'by' | 'asker'> | null): string {
  return ask === null ? '' : `, by ${stoppedBy(ask.by, ask.asker)}`
}

/**
 * True when the person's Stop ended the conversation's last ended turn. The questions it owed then
 * are not put to it again on its next turn: no reminder, and no line under who waits on it.
 */
export function aPersonStoppedIt(
  last: LastEndedTurn | null,
  itsLastStop: () => AskToStop | null,
): last is LastEndedTurn {
  return (
    last !== null &&
    last.who === 'a-person' &&
    (last.how === 'it-finished' || last.how === 'it-was-stopped') &&
    itsLastStop()?.turn === 'the-turn-that-ended-last'
  )
}
