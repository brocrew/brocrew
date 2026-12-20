// ⚑ **A TYPE and nothing else** (467), so this module's own rule survives the import: it cannot
// reach a database, a host, a clock or a filesystem, and an edge that is erased at build time
// cannot give it one. ⚠️ `questions.ts` does not import this file, so the checker sees no cycle.
import type { WorkInHand } from './question-contracts'
import type { HeldWork, PieceRow, TaskState, WorkGivenOut } from './task-contracts'
import { TASK_IS_OPEN } from './work-report-contracts'

/**
 * 🔴 **D-016 · how a piece of work is named — its LABEL, `W1.4.2`, built and read in one module.**
 *
 * ⚑ **A label is the numbers from the root down.** A conversation with no parent owns a root, and
 * roots are numbered across this app (`W1`, `W2`); a piece given under another is numbered under
 * its parent (`W1.1`, `W1.2`). Numbers are never reused (`work_sequence`), so one label names one
 * piece for good, and a label a model or a person quotes can be resolved one level at a time.
 *
 * ⛔ **Every surface that names a piece says its label, never its id**: the brief's sender line,
 * the notices a giver is pushed, `list_tasks`' lines, the person's queue and the transcript's cards
 * — and, since D-016 · commit 7, every sentence that names another conversation, by the piece it
 * owns ({@link theConversationCalled}). An id (`work_…`) is what a door takes back; every door that
 * takes a piece takes the label too, and every door that takes an agent takes the label of a piece
 * it owns.
 *
 * ⚑ **And a person's rename of a piece** (R4): {@link RetitleRail}, the words for each, and what
 * the door answers.
 *
 * ⚑ **In `shared/`**, so main and the renderer can use the same spelling. The row projections
 * read the shared task-state table and use type-only row imports.
 */

/**
 * ⛔ **The most characters a piece's title may hold** — `give_work`'s and `update_work`'s bound.
 *
 * ⚑ A title is the line a person and a model read beside the label ({@link pieceLine}); the brief is
 * where the work is said at length, and it has no bound of this kind.
 */
export const PIECE_TITLE_CHARS = 200

/** `'W'` + the numbers from the root down, joined by `'.'`: `[1]` → `'W1'`, `[1, 4, 2]` → `'W1.4.2'`. */
export function pieceCalled(numbers: readonly number[]): string {
  return `W${numbers.map((number) => String(number)).join('.')}`
}

/**
 * ⚑ **{@link pieceCalled}'s inverse** — `null` unless the label is exactly `W<n>(.<n>)*`, with every
 * `n` at least 1 and written with no leading zero.
 *
 * ⛔ **Strict, so one piece has one spelling.** `W01` and `w1` are not `W1`: a lookup that admitted
 * them would let two strings name one piece, and a stored label that is not one this module writes
 * is dropped where it is read rather than repaired.
 */
export function pieceNumbersOf(label: string): readonly number[] | null {
  if (!/^W[1-9][0-9]*(\.[1-9][0-9]*)*$/.test(label)) return null
  const numbers = label.slice(1).split('.').map(Number)
  return numbers.every(Number.isSafeInteger) ? numbers : null
}

/**
 * ⚑ **How a piece is named beside its title**, in words a model or a person reads:
 * `'W1.2 · Draft the plan'`. ⛔ A root nobody has titled yet reads as its label alone.
 */
export function pieceLine(label: string, title: string | null): string {
  return title === null ? label : `${label} · ${title}`
}

/**
 * ⚑ **F033 · how a piece ended, when it names a conversation that holds nothing open** — its state:
 * answered, taken back (`withdrawn`) or closed. ⚑ A root never ends, so it never carries one.
 */
export type HowAPieceEnded = 'answered' | 'withdrawn' | 'closed'

/**
 * ⚑ **F033 · {@link HowAPieceEnded} in the words a model or a person reads beside the piece** — a
 * withdrawn piece is one *taken back*, as `withdraw_task` and its refusals say it.
 */
export const HOW_A_PIECE_ENDED_SAID: Readonly<Record<HowAPieceEnded, string>> = {
  answered: 'answered',
  withdrawn: 'taken back',
  closed: 'closed',
}

/**
 * 🔴 **D-016 · commit 7 · R2 — the work that names a conversation** — `SessionStore.workThatNames`'
 * answer: a label, and the title it now stands under (`null`: a root nobody has titled yet).
 *
 * ⚑ **F033 · and what is true of it beside that** — a piece is named while it is open, and only the
 * newest of several is: `more` says how many other open pieces it holds. With none open, the piece
 * that ended last names it, and `ended` says how — so an idle helper never reads as working on a
 * piece it already handed back. ⚠️ Each is absent when it does not apply — a root, one open piece,
 * or a sentence about one piece (`SessionStore.workThatNamesUnder`), which says what became of that
 * piece itself.
 */
export interface WorkThatNamesIt {
  readonly definitionOfDone?: string | null
  readonly label: string
  readonly title: string | null
  /** ⚑ **F033** — how many more open pieces it holds than this one; absent for none. */
  readonly more?: number
  /**
   * Those `more` other open pieces, newest given first, on the conversation list's row only, so
   * every screen lists them from that row (1505).
   */
  readonly others?: readonly {
    readonly piece: string
    readonly label: string
    readonly title: string | null
  }[]
  /** ⚑ **F033** — how this piece ended, when nothing it holds is open; absent while it is open. */
  readonly ended?: HowAPieceEnded
}

/**
 * 🔴 **The open work a conversation is holding, as a person refers to it** (467) — one derivation,
 * for the two readers that have to agree.
 *
 * ⛔ **{@link TASK_IS_OPEN} decides what *open* means, and `stalled` is inside it**: nothing is
 * driving that work and the work has not ended, which is exactly the state a person wants to see
 * beside a frozen child. ⚠️ A second reader filtering by hand would have been free to read
 * `stalled` as closed, and the two lists would have disagreed about one conversation.
 *
 * ⚑ **The order is the fold's own** — the order the pieces were given in — and is not re-imposed
 * here. A caller that wants another one sorts what it is given. ⚠️ A root is not a row, so it is not
 * here: what a root-owner holds beside its pieces is its conversation's own work.
 */
export function openWorkOf(pieces: readonly PieceRow[]): readonly WorkInHand[] {
  return pieces
    .filter((piece) => TASK_IS_OPEN[piece.state])
    .map((piece) => ({ label: piece.label }))
}

/**
 * ⛔ **{@link WorkGivenOut} from the row it is derived from, in one place** (508).
 *
 * ⚠️ **Here rather than in the store, because it is a fact about the two SHAPES** and neither of
 * them can reach a database. ⛔ The absences are built the way the wire spells them —
 * `...(x === null ? {} : { x })` — so a row this app wrote and a row read back out of a
 * `.brobot` bundle are the same value.
 */
export function workGivenOut(row: PieceRow, givenToProfile: string | null): WorkGivenOut {
  return {
    piece: row.piece,
    label: row.label,
    title: row.title,
    ...(row.definitionOfDone === undefined ? {} : { definitionOfDone: row.definitionOfDone }),
    state: row.state,
    ...(row.outcome === null ? {} : { outcome: row.outcome }),
    ...(row.needsUserAction ? { needsUserAction: true as const } : {}),
    ...(row.stalledBecause === null ? {} : { stalledBecause: row.stalledBecause }),
    givenToProfile,
    givenAt: row.givenAt,
    ...(row.givenFolder === undefined ? {} : { givenFolder: row.givenFolder }),
  }
}

/**
 * 🔴 **The one piece of work an id names, as a person refers to it — or `null` because this
 * conversation holds no such row** (474, from `463` F4).
 *
 * ⛔ **{@link TASK_IS_OPEN} is NOT asked here, and the difference from {@link openWorkOf} is the
 * point.** A question outlives the work it was about: a worker asks about W1.3, the giver answers a
 * day later, and it has finished in between. ⚠️ Filtering to open work would turn *"this is about
 * W1.3"* into *"nothing answers to it"* the moment the work ended, which is a sentence about this
 * app's filter wearing the clothes of a sentence about the ledger.
 *
 * ⚑ **The FIRST match, and a second cannot exist**: a piece id is `work_<uuid4>` and
 * `derivePieces` opens one row per give, so an id that matches twice in one ledger is a defect
 * elsewhere and not a state this predicate should have an opinion about.
 */
export function workNamed(pieces: readonly PieceRow[], piece: string): WorkInHand | null {
  const found = pieces.find((one) => one.piece === piece)
  return found === undefined ? null : { label: found.label }
}

/**
 * 🔴 **D-006 · the one derivation of {@link HeldWork}**, over the pieces a conversation was GIVEN,
 * COMPOSED ({@link composeWhatEachPieceIsWaitingOn}) — so a turn that ended with its work out with a
 * helper reads that wait, never *stalled* (`609`: a stall is reported at the broken link).
 *
 * ⚑ **Open work speaks first**: any of it stalled → `stalled`; any other open work → `null` (a wait,
 * or a turn driving it, already says so — and a piece a person gave, waiting on them, is said on
 * the piece only: plan ruling 9). ⚑ **With nothing open, the work that ended LAST** decides:
 * `answered`, with what its owner said of it; taken back or closed → `null`. No work → `null`.
 */
export function whereTheWorkItHoldsStands(
  held: readonly PieceRow[],
  /**
   * A root belongs to a person-started conversation whose overall work stays open. Answered work taken on for that person must not make the conversation read as over; it awaits their next words. Open held work, including stalls, still contributes here.
   */
  ownsARoot = false,
): HeldWork | null {
  const open = held.filter((piece) => TASK_IS_OPEN[piece.state])
  if (open.length > 0) {
    return open.some((piece) => piece.state === 'stalled') ? { state: 'stalled' } : null
  }
  if (ownsARoot) return null
  const last = theOneThatEndedLast(held)
  return last?.state === 'answered' ? { state: 'answered', outcome: last.outcome } : null
}

/**
 * ⚑ **The piece that ended last**, among pieces in the order they were given — the latest
 * `endedAt`, and of two that ended together the one given later. ⚠️ One choice for
 * {@link whereTheWorkItHoldsStands} and {@link theWorkThatNamesItAmong}, so a plate's word and the
 * name beside it are never about two different pieces.
 */
function theOneThatEndedLast<Piece extends Pick<PieceRow, 'endedAt'>>(
  held: readonly Piece[],
): Piece | null {
  let last: Piece | null = null
  for (const piece of held) {
    if (last === null || (piece.endedAt ?? 0) >= (last.endedAt ?? 0)) last = piece
  }
  return last
}

/**
 * 🔴 **F033 · the work that names a conversation that owns no root, among the pieces it holds** —
 * in the order they were given, the fold's own.
 *
 * ⚑ **Open work names it**: the newest open piece, and how many more it holds open. ⚑ **With
 * nothing open, the piece that ended last names it, marked with how** — answered, taken back or
 * closed ({@link theOneThatEndedLast}). No piece at all → `null`: its agent's name alone.
 *
 * ⛔ **Never the newest piece however it ended** (F033): an idle helper read as the owner of work it
 * had already handed back — Arjun as *"the owner of W1.48"* with nothing held, and Ada as working on
 * a test taken back two and a half hours before. ⚑ **The last piece, marked, rather than the name
 * alone**: two conversations of one agent stay two names, and the address a sentence hands back
 * stays a label — an ended piece's label still names its owner.
 */
export function theWorkThatNamesItAmong(
  held: readonly Pick<PieceRow, 'label' | 'title' | 'state' | 'endedAt'>[],
): WorkThatNamesIt | null {
  const open = held.filter((piece) => TASK_IS_OPEN[piece.state])
  const newest = open.at(-1)
  if (newest !== undefined) {
    return {
      label: newest.label,
      title: newest.title,
      ...(open.length > 1 ? { more: open.length - 1 } : {}),
    }
  }
  const last = theOneThatEndedLast(held)
  if (last === null) return null
  return { label: last.label, title: last.title, ...howItEnded(last.state) }
}

/** ⚑ **F033** — `{ ended }` for a state a piece ends in, and nothing for an open one. */
function howItEnded(state: TaskState): { readonly ended?: HowAPieceEnded } {
  return state === 'answered' || state === 'withdrawn' || state === 'closed' ? { ended: state } : {}
}

/**
 * ⚑ **F088 · one piece, as a sentence about it names it** — its label and the title it stands under
 * now, marked with how it ended once it has ({@link howItEnded}), so the piece a message is about
 * reads as {@link theWorkThatNamesItAmong} would mark it. ⚑ No count: it is one piece.
 */
export function onePieceAsItStands(
  piece: Pick<PieceRow, 'label' | 'title' | 'state'>,
): WorkThatNamesIt {
  return { label: piece.label, title: piece.title, ...howItEnded(piece.state) }
}

/**
 * ⚑ **F033 · the work that names a conversation, as one line** — `W1.3 · Ship the page`;
 * `W1.3 · Ship the page (and 2 more)` beside more open pieces; `W1.1 · Plan the trip (answered)`,
 * `(taken back)` or `(closed)` once it ended — parenthesised, so a title's own commas never run
 * into it. ⚑ The one spelling every sentence draws ({@link theOwnerOf}), and the window's rail row,
 * palette, header title and Team roster draw it too.
 */
export function theWorkThatNamesItSaid(named: WorkThatNamesIt): string {
  const line = pieceLine(named.label, named.title)
  if (named.ended !== undefined) return `${line} (${HOW_A_PIECE_ENDED_SAID[named.ended]})`
  return named.more === undefined || named.more < 1
    ? line
    : `${line} (and ${String(named.more)} more)`
}

/**
 * {@link theWorkThatNamesItSaid} without the label before the title, for a narrow surface: the
 * title, then what follows it (a count of more, or how it ended); `untitled` when the work has no
 * title yet.
 */
export function theWorkThatNamesItSaidWithoutItsLabel(
  named: WorkThatNamesIt,
  untitled: string,
): string {
  const said = theWorkThatNamesItSaid(named)
  return `${named.title ?? untitled}${said.slice(pieceLine(named.label, named.title).length)}`
}

/**
 * ⚑ **F033 · the work that names a conversation, as one piece alone** — its label and title, with no
 * count of more and no word on how it ended: for a sentence about one question, one message or one
 * wait, which says what became of its own subject itself (*"is waiting on an answer"*, a line's
 * *"· open"*, a wait's *"+1"*), so a second state word beside the name would read as about it.
 */
export function theWorkAlone(named: WorkThatNamesIt | null): WorkThatNamesIt | null {
  return named === null ? null : { label: named.label, title: named.title }
}

const OWNER_OF = 'the owner of '

/**
 * ⚑ **R3 · a conversation named by the piece it owns** — `the owner of W1.2 · Build the pages` —
 * ⚑ F033 · with what {@link theWorkThatNamesItSaid} adds beside it.
 */
export function theOwnerOf(named: WorkThatNamesIt): string {
  return `${OWNER_OF}${theWorkThatNamesItSaid(named)}`
}

/**
 * 🔴 **R3 · the ONE way a sentence names another conversation** — its agent's name and the piece it
 * owns: `Ada (the owner of W1.2 · Build the pages)`; its agent's name alone when it holds no piece.
 * ⛔ Never an id: a sentence that needs one to be passed back says {@link anAddressOf}.
 */
export function theConversationCalled(agent: string, named: WorkThatNamesIt | null): string {
  return named === null ? agent : `${agent} (${theOwnerOf(named)})`
}

/**
 * The agent's name alone, from what {@link theConversationCalled} said: `Ada` for
 * `Ada (the owner of W1.2 · Build the pages)`. A name that holds no piece is already alone.
 */
export function theAgentCalled(called: string): string {
  const at = called.indexOf(` (${OWNER_OF}`)
  return at < 0 ? called : called.slice(0, at)
}

/**
 * ⚑ **R3 · what a reader passes back to name a conversation** — the label of the piece that names it,
 * which every door that takes an agent takes (R1), or its id when it holds no piece and has no label.
 */
export function anAddressOf(named: WorkThatNamesIt | null, id: string): string {
  return named === null ? id : named.label
}

/**
 * 🔴 **D-016 · commit 7 · R4 — why a person's rename was refused** — the door names a piece a person
 * gave or a conversation gave. ⚑ See
 * {@link RETITLE_SAID} for what each says.
 */
export type RetitleRail =
  /** No piece has that label or id. */
  | 'no-piece-by-that-name'
  /**
   * Blank once trimmed. ⚑ The other bound every title has, {@link PIECE_TITLE_CHARS}, is held where
   * the title enters — the wire and the header's field — so a longer one never reaches the door.
   */
  | 'a-title-is-one-line'

/** ⚑ **R4 · the words for each, a person's** — the header shows them under the field. */
export const RETITLE_SAID: Readonly<Record<RetitleRail, string>> = {
  'no-piece-by-that-name': 'Nothing was renamed: this app holds no piece by that name.',
  'a-title-is-one-line': `Nothing was renamed: a title is one line of 1 to ${String(PIECE_TITLE_CHARS)} characters.`,
}

/**
 * 🔴 **R4 · what the rename answers** — the piece as it now stands, or the rail and its words.
 *
 * A refusal is a value, `AgentRemoved`'s shape: each is a person's ordinary mistake, and a
 * thrown error would reach the header as *the app broke*.
 */
export type WorkRetitled =
  | { readonly ok: true; readonly piece: string; readonly label: string; readonly title: string }
  | { readonly ok: false; readonly rail: RetitleRail; readonly reason: string }

/**
 * Why a person's take-back was refused: the piece has moved on or is not there, or its
 * conversation is still starting, or the brief carrying the piece is on its way to it. The window
 * says each.
 */
export type PersonTakeBackRail =
  'not-a-stopped-piece' | 'that-conversation-has-not-started' | 'that-work-is-being-sent'

/**
 * What a person's take-back answers: the piece taken back, whether its first brief reached its
 * holder, and whether its turn was asked to stop. A refusal names its rail instead.
 */
export type WorkTakenBackByAPerson =
  | {
      readonly ok: true
      readonly piece: string
      readonly label: string
      readonly askedItsTurnToStop: boolean
      readonly briefNeverDelivered?: true
    }
  | { readonly ok: false; readonly rail: PersonTakeBackRail }

/**
 * Why a person's close was refused: the piece is not stopped work *Waiting on you* lists (a piece a
 * conversation gave whose holder stopped with it, or a `stopped` work incident), or one of take
 * back's reasons to try again. The window says each.
 */
export type PersonCloseRail =
  'not-a-stopped-piece' | 'that-conversation-has-not-started' | 'that-work-is-being-sent'

/**
 * What a person's close answers: the piece closed, whether its brief never reached its holder, and
 * whether the turn working on it was asked to stop. A refusal names its rail instead.
 */
export type WorkClosedByAPerson =
  | {
      readonly ok: true
      readonly piece: string
      readonly label: string
      readonly askedItsTurnToStop: boolean
      readonly briefNeverDelivered?: true
    }
  | { readonly ok: false; readonly rail: PersonCloseRail }
