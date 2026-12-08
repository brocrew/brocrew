/**
 * The words every tool refusal shares, read by the host, which records them, and the window,
 * which draws them. Each door keeps its own table from its rails to these words.
 */

/** How long a refusal is expected to be true for. */
export const RAIL_PERMANENCES = [
  /** This exact call can never succeed. Change the call, not the world. */
  'permanent',
  /** Somebody has to decide something: a switch, a grant, a directory that must exist. */
  'until-a-person-changes-it',
  /** The world is simply busy right now, and will stop being. This is the only retryable kind. */
  'while-this-holds',
] as const

export type RailPermanence = (typeof RAIL_PERMANENCES)[number]

/** Rows are read back unchecked, and an older build may have written another word. */
export function isRailPermanence(said: unknown): said is RailPermanence {
  return typeof said === 'string' && (RAIL_PERMANENCES as readonly string[]).includes(said)
}

/** The clause a person reads for each, in the transcript and in the digest. */
export const PERMANENCE_SAID: Readonly<Record<RailPermanence, string>> = {
  permanent: 'this exact call can never succeed',
  'until-a-person-changes-it': 'until somebody changes it',
  'while-this-holds': 'only while the reason lasts',
}

/** A word this build does not know is printed as itself. */
export function permanenceSaid(permanence: string): string {
  return isRailPermanence(permanence) ? PERMANENCE_SAID[permanence] : permanence
}

/**
 * What the caller may do instead, as a fixed word that carries no request data. A rail has one
 * exactly when the app can retry it.
 */
export const REFUSAL_REMEDIES = [
  /** Something is in flight or briefly short; it does not promise the retry succeeds. */
  'make-the-same-call-when-this-settles',
  /** No rail gives this any more; stored `tool_refused` rows carry it. */
  'shorten-the-summary-and-attach-the-long-form',
  /** No rail gives this any more; stored `tool_refused` rows carry it. */
  'shorten-the-answer-or-put-the-long-form-in-a-file',
  'answer-every-part-the-request-asks-for',
  /** The stored spelling says *workspace* and *markdown*; the file may be anywhere, of any kept type. */
  'offer-a-workspace-markdown-file-that-reads',
  'change-what-you-sent-and-call-again',
] as const

export type RefusalRemedy = (typeof REFUSAL_REMEDIES)[number]

/**
 * An unknown or absent remedy is drawn as nothing: it names an act this build cannot vouch for.
 */
export function isRefusalRemedy(said: unknown): said is RefusalRemedy {
  return typeof said === 'string' && (REFUSAL_REMEDIES as readonly string[]).includes(said)
}

export function refusalReason(reason: string): string {
  if (reason === '' || reason.trim() !== reason)
    throw new Error('A refusal reason must be nonempty and have no boundary whitespace.')
  return reason
}

/** How much of a refusal's sentence its row keeps, in code points. */
export const MAX_REFUSAL_TOLD = 4_000

/** A refusal's sentence as its row keeps it — see `ToolRefusedEvent.told`. */
export interface RefusalTold {
  /** The first {@link MAX_REFUSAL_TOLD} code points of the sentence the caller was handed. */
  readonly text: string
  /** Code points cut off the end. `0` normally. A count, never an ellipsis in {@link text}. */
  readonly dropped: number
}

/**
 * A sentence as a row keeps it: cut at {@link MAX_REFUSAL_TOLD}, with the count of what was cut.
 * Cut by code point, so no half of a character is left at the end.
 */
export function refusalToldOf(sentence: string): RefusalTold {
  // A string this short in UTF-16 units cannot be over the bound in code points.
  if (sentence.length <= MAX_REFUSAL_TOLD) return { text: sentence, dropped: 0 }
  const points = [...sentence]
  const over = points.length - MAX_REFUSAL_TOLD
  return over <= 0
    ? { text: sentence, dropped: 0 }
    : { text: points.slice(0, MAX_REFUSAL_TOLD).join(''), dropped: over }
}

/** A stored row's `told`, with its shape checked and the bound met again, or `undefined`. */
export function storedRefusalTold(stored: unknown): RefusalTold | undefined {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return undefined
  const { text, dropped } = stored as { text?: unknown; dropped?: unknown }
  if (typeof text !== 'string' || text === '') return undefined
  if (typeof dropped !== 'number' || !Number.isSafeInteger(dropped) || dropped < 0) return undefined
  const kept = refusalToldOf(text)
  const counted = kept.dropped + dropped
  if (!Number.isSafeInteger(counted)) return undefined
  return { text: kept.text, dropped: counted }
}

/**
 * Tool refusals stay separate from spawn rails and share their payload grammar.
 * Historical ledger rows retain their original refusal strings.
 */
export const TOOL_REFUSALS = [
  'theme-invalid',
  'theme-is-built-in',
  'theme-exists',
  'theme-unknown',
  'theme-too-large',
  // Unknown conversations and conversations outside the call’s reach share this answer.
  'no-such-agent',
  'malformed-request',
  'agent-cannot-take-a-message',
  // A reservation’s launch is still in flight, excluding a reservation already closing.
  // The same launch state uses this word at each door that can meet it.
  'that-conversation-has-not-started',
  // The message targets its sender. Retrying or changing grants cannot make that call valid.
  'that-agent-is-you',
  // An admitted launch failed for a classified reason; admission itself did not refuse it.
  // Timeout, temporary shortages and an unusable program have separate words. Unknown errors propagate.
  'agent-did-not-start',
  // An admitted provider launch timed out. Its launch is stopped and reservation abandoned
  // so another call can attempt a new launch, without a promise that it succeeds.
  'agent-took-too-long-to-start',
  // A give waited for another launch and that launch failed. A new give may start a conversation.
  'the-start-it-waited-on-did-not-happen',
  // A temporary descriptor, process-slot or memory shortage prevented a start.
  // Classification uses errno, not provider text; retry may succeed when resources return.
  'agent-could-not-start-just-now',
  // The program or folder cannot be used, or the provider refuses the start.
  // The detail names the cause; temporary shortages and timeouts use separate words.
  'agent-could-not-be-started',
  // The folded name already exists. Creation refuses rather than adopting that identity;
  // the caller needs a different name.
  'agent-name-taken',
  // The piece has a completed reply and cannot be withdrawn. New work requires a new give.
  'that-piece-was-already-answered',
  // The piece was already withdrawn; a repeated withdrawal cannot report a new success.
  'that-piece-was-already-taken-back',
  // The brief or its update is in flight. It cannot be cancelled while the send owns it;
  // retry after handover settles, so the ledger cannot say both cancelled and sent.
  'that-work-is-being-sent',
  // Only the person and the profile that created the agent write its standing rules directly.
  'may-not-write-rules',
  // The call names the caller’s own root for a follow-up, brief or close. Ask the person
  // and answer in the conversation; keeping files on that root remains allowed.
  'that-is-your-own-work',
  // An admitted wake still awaits confirmation that the previous run stopped or finalized.
  // Another attempt cannot succeed while that lifetime remains held.
  'that-conversation-is-still-stopping',
  // A wake failed on a resume, provider, program or folder problem needing attention.
  // Temporary setup shortages have their own word; the detail names the observed cause.
  'that-conversation-could-not-be-resumed',
  // A wake met a temporary descriptor, process-slot or memory shortage in the error cause chain.
  // Classification uses errno, not provider text; retry may succeed when resources return.
  'that-conversation-could-not-be-woken-just-now',
  // No piece available to the call matches this name.
  'no-piece-by-that-name',
  // The piece ended, so status, brief, close and kept-file changes are refused. Its title may change.
  'that-piece-has-ended',
  // The piece already closed. Another ending has nothing to do.
  'that-piece-was-already-closed',
  // The caller has no person-given root under which to take on work.
  'no-work-of-your-own',
  'work-record-unavailable',
  // The profile name is not held by the app; this differs from a conversation id or piece label.
  'no-agent-by-that-name',
  // The requested name or address is registered. A request adds a server and never edits one.
  'server-already-registered',
] as const

export type ToolRefusal = (typeof TOOL_REFUSALS)[number]

/** Policy facts recorded for a refusal, without the request's detail, ids or folders.
 * The row records that it was refused; keep the caller's sentence rather than deriving it again.
 */
export interface RefusalFacts {
  readonly rail: string
  readonly permanence: RailPermanence
  readonly retryable: boolean
  /** Static next act from the closed remedy vocabulary; it carries no request data. */
  readonly remedy: RefusalRemedy | null
  /** The payload's actual caller-facing sentence when present, never provider text. */
  readonly told?: RefusalTold
}
