import { givenByAConversation } from './given-by-a-conversation'
import type { PieceRow, TaskStallCause } from './task-contracts'
import type { WhoStoppedIt } from './who-did-it'

/**
 * Shared wording for the observed cause. A turn ending with open work says nothing about what
 * the holder wrote.
 */
export const UNDRIVEN_SENTENCES: Readonly<Record<TaskStallCause, string>> = {
  // 🔴 **624 · what is claimed is the WORK's state and never the agent's speech** (`HO-095` §5.2).
  // ⛔ *and it replied nothing* was false beside `614`'s quotation of the agent's own last words.
  turn_ended: 'its turn ended with this work still open.',
  turn_interrupted: 'it was stopped.',
  app_restarted: 'the app restarted while it was open.',
  cut_off_in_a_row: 'it was cut off several times in a row, and a message lets it go on.',
  // True of everything that ends a brief unsent: an attachment that vanished, a restart, a link lost
  // on the way, after which nobody can say whether it arrived. The specific reason rides
  // {@link UnqueuedMessageEvent.detail}, where a person reads it on the row the message left behind.
  message_never_sent: "it isn't confirmed that its message arrived.",
  could_not_be_reopened:
    'the conversation it was given to could not be reopened, and a new conversation of the same agent took its place.',
  background_stopped:
    'it was waiting on background work, and that work stopped when its conversation ended.',
  // ⚑ **F074** — the provider and the reset are said where the row carries them
  // ({@link PieceRow.stoppedOnALimit}, `reply-rails.ts`' `theLimitSentence`); this is the sentence
  // without them.
  provider_limited: 'its turn ended because its provider’s usage limit was reached.',
  // ⚑ **F076** — whether this app reopened it is said where the row carries it
  // ({@link PieceRow.stoppedOnALogin}, `reply-rails.ts`' `theLoginSentence`); this is the sentence
  // without it.
  // ⚑ The login may be a sign-in or an API key a person saved, on either provider; the row says
  // which ({@link StoppedOnALogin}).
  login_refused:
    'its turn failed because its provider refused the sign-in or API key its conversation was started with.',
  billing_refused:
    'its turn failed because its provider would not bill the account it runs on; a person has to add credit to that account.',
  // Said as its agent may still run there: a server out of reach when it was removed was not stopped.
  server_removed:
    'the server it was on was removed; nothing more comes from it unless that server is added again.',
}

/**
 * What a giver is told once of a piece: that its server was removed, and apart from that that it
 * stopped. So neither uses up the other.
 */
export const toldOf = (piece: string, cause: TaskStallCause | null): string =>
  cause === 'server_removed' ? `${piece} ${cause}` : piece

/** Shared cause wording, without the terminal period. */
export function undrivenSentence(cause: TaskStallCause): string {
  return UNDRIVEN_SENTENCES[cause].replace(/\.$/, '')
}

/** Whether the app's own end stalled it, whatever it says of going on. */
export function aRestartStalledIt(cause: TaskStallCause | null): boolean {
  return cause === 'app_restarted' || cause === 'cut_off_in_a_row'
}

/**
 * Which causes can carry the preceding ask to stop. The ask and the recorded cause are
 * independent facts.
 */
export const AN_ASK_RIDES_ON: Readonly<Record<TaskStallCause, boolean>> = {
  turn_ended: true,
  turn_interrupted: true,
  app_restarted: false,
  cut_off_in_a_row: false,
  message_never_sent: false,
  could_not_be_reopened: false,
  background_stopped: false,
  // ⚑ **F074** — a turn's ending, so an ask before it rides beside it as on `turn_ended`.
  provider_limited: true,
  // ⚑ **F076** — a turn's ending too.
  login_refused: true,
  billing_refused: true,
  server_removed: false,
}

/**
 * Which stalls a new drive of the same piece can end. An unsent brief or a removed
 * conversation cannot be driven this way.
 */
export const ITS_OWNER_RUNNING_AGAIN_DRIVES_IT: Readonly<Record<TaskStallCause, boolean>> = {
  turn_ended: true,
  turn_interrupted: true,
  app_restarted: true,
  cut_off_in_a_row: true,
  message_never_sent: false,
  // ⚑ **D-017 · R10** — nothing runs the old conversation again.
  could_not_be_reopened: false,
  // ⚑ Its owner, started again, is told what stopped and drives the work again.
  background_stopped: true,
  // ⚑ **F074** — its next turn, after the limit, drives it again.
  provider_limited: true,
  // ⚑ **F076** — its next turn, on the current login, drives it again.
  login_refused: true,
  billing_refused: true,
  // Nothing there is started again while its server is gone.
  server_removed: false,
}

/**
 * An unrequested ordinary ending after answering a person leaves the work waiting for that
 * person.
 */
export const A_TURN_THAT_ANSWERED_A_PERSON_ENDS_ON: Readonly<Record<TaskStallCause, boolean>> = {
  turn_ended: true,
  // ⚑ The other endings of a turn, each a fact its giver is owed.
  turn_interrupted: false,
  provider_limited: false,
  login_refused: false,
  billing_refused: false,
  background_stopped: false,
  // ⚑ And the causes no turn ends on.
  app_restarted: false,
  cut_off_in_a_row: false,
  message_never_sent: false,
  could_not_be_reopened: false,
  server_removed: false,
}

/**
 * The stalls a wait on purpose outlasts: the drive ended while nothing was owed. ⛔ Not a
 * brief that never reached its holder, nor a holder that can never be reopened — both leave the
 * piece with nobody, and its giver must be told — nor a stall only a person can clear.
 */
export const A_WAIT_ON_PURPOSE_OUTLASTS: Readonly<Record<TaskStallCause, boolean>> = {
  turn_ended: true,
  turn_interrupted: true,
  app_restarted: true,
  cut_off_in_a_row: true,
  background_stopped: true,
  message_never_sent: false,
  could_not_be_reopened: false,
  provider_limited: false,
  login_refused: false,
  billing_refused: false,
  server_removed: false,
}

/**
 * An agent-given piece that has stalled and whose giver has no delivery receipt. This is
 * displayed alongside the person’s requests.
 */
export interface StalledWork {
  /** The piece, by id — `PieceRow.piece`, copied. */
  readonly piece: string
  /** The label a person says out loud — `PieceRow.label`. */
  readonly label: string
  /** What the piece is called — `PieceRow.title`, the newest title. */
  readonly title: string
  /** ⛔ **The conversation HOLDING the work** — `PieceRow.owner`. This is where a person goes. */
  readonly owner: string
  /** Display name of the agent holding the piece. */
  readonly ownerName: string
  /** Conversation that gave the piece, including a giver that was later replaced. */
  readonly giver: string
  /** What the giver is called in a sentence a person reads — {@link ownerName}'s naming (`732`). */
  readonly giverName: string
  /**
   * ⛔ **What the engine OBSERVED stopped it** — `PieceRow.stalledBecause`, which is non-null if and
   * only if the state is `stalled` and is therefore never optional here.
   */
  readonly because: TaskStallCause
  /** Who asked for the stop, when that fact applies to this cause. */
  readonly askedToStop: StalledWorkAsk | null
  /**
   * 🔴 **When that observation was made, epoch ms, or null because the row predates the stamp**
   * (484 added `stalledAt`).
   *
   * ⛔ **Null is ordered explicitly and never by a `?? 0`** — `byBlockedSince`'s ruling, which this
   * band's own order carries rather than re-decides: an unknown age is not an old age.
   */
  readonly stalledAt: number | null
}

/**
 * 🔴 **729 · who asked a stalled piece of work's turn to stop** — {@link StalledWork.askedToStop}.
 *
 * ⚑ **The row's two facts, and the name main can make of the second** — the band's own reason for
 * naming main-side: a renderer cannot turn a `sess_<uuid>` into a word.
 */
interface StalledWorkAsk {
  /** ⛔ Off the row's own actor (`AskToStop.by`) — a person, an agent, or a caller this app cannot name. */
  readonly by: WhoStoppedIt
  /** ⚑ The asking conversation — present only when {@link by} is `an-agent`, else `null`. */
  readonly asker: string | null
  /** Display name of the asking agent and the piece it owns, or null when no agent asked. */
  readonly askerName: string | null
}

/** A piece ID is unique across conversations. */
export const stalledWorkKey = (work: StalledWork): string => work.piece

/** Render the shared cause wording as a sentence. */
export function stalledWorkSaid(work: StalledWork): string {
  const said = undrivenSentence(work.because)
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}.`
}

/** Narrow a stalled piece to its recorded cause. */
export function stalledWithACause<T extends Pick<PieceRow, 'state' | 'stalledBecause'>>(
  piece: T,
): piece is T & { readonly stalledBecause: TaskStallCause } {
  return piece.state === 'stalled' && piece.stalledBecause !== null
}

/**
 * Shared eligibility for telling a giver or listing the stall for a person. A conversation
 * must have given the piece.
 */
export function aStallItsGiverCanBeToldOf<
  T extends Pick<PieceRow, 'state' | 'stalledBecause' | 'giver'>,
>(piece: T): piece is T & { readonly giver: string; readonly stalledBecause: TaskStallCause } {
  return stalledWithACause(piece) && givenByAConversation(piece)
}
