import type { PieceRow, WhatAConversationIsWaitingOn } from './task-contracts'
import {
  TASK_IS_OPEN,
  TASK_STATES,
  type ConversationWait,
  type TaskState,
  type TaskWait,
} from './work-report-contracts'

/** ⚑ **The same waits as data**, filtered out of {@link TASK_STATES} rather than retyped. */
export const TASK_WAITS: readonly TaskWait[] = TASK_STATES.filter((state): state is TaskWait =>
  state.startsWith('waiting-on-'),
)

/** Narrow a task state to its waiting forms. */
export function theWaitIn(state: TaskState): TaskWait | null {
  return state.startsWith('waiting-on-') ? (state as TaskWait) : null
}

/** ⚑ The same, as data — filtered out of {@link TASK_WAITS}, never retyped. */
export const CONVERSATION_WAITS: readonly ConversationWait[] = TASK_WAITS.filter(
  (wait): wait is ConversationWait =>
    wait !== 'waiting-on-the-person-who-asked' &&
    wait !== 'waiting-on-the-person-who-wrote' &&
    wait !== 'waiting-on-purpose',
)

/**
 * 🔴 **What each of the waits STANDS FOR, in the register a state name cannot carry** (603 as one
 * constant, generalised by 609).
 *
 * ⛔ **`pieceText`'s own rule (`taskText` until D-016), which every member owes exactly as the five causes do:** *"A state
 * name is this app's vocabulary; 'its turn ended with this work still open' is the fact it stands
 * for, and a reader deciding what to do next needs the fact."* ⚠️ **`624` moved the words that
 * rule is quoted with and not the rule** — see {@link UNDRIVEN_SENTENCES}.
 *
 * ⚑ A bare `waiting-on-a-person` on a line a model reads would be a word with nothing behind it —
 * `a-closed-vocabulary-guards-what-a-member-says`.
 *
 * ## ⚠️ Keyed by {@link TaskWait} and not by {@link TaskState}, and the narrowing is the point
 *
 * ⛔ **A `Record<TaskState, string | null>` would have made `null` mean two things** — *this state
 * needs no fact* for `answered`, and *this state's fact lives in another table keyed by another
 * vocabulary* for `stalled`. ⚑ Keying it to the family keeps one meaning: **every entry here is the
 * fact a wait stands for, and a wait cannot be added without one.**
 *
 * ⚠️ **Not in {@link UNDRIVEN_SENTENCES}, and the separation is the invariant.** That table is
 * keyed by {@link TaskStallCause} and every entry answers *what the engine observed STOPPING this
 * work*; nothing stopped in any of these. ⛔ An entry there would make `stalledBecause` non-null
 * for a state that is not `stalled`, which is the one thing {@link composeWhatEachPieceIsWaitingOn}
 * clears the fields to prevent — and the one thing the fold's own wait never writes.
 *
 * ⚑ **No full stop and no speaker**, {@link A_PERSON_MUST_ACT}'s shape: the line each lands on
 * already names the piece and the reader.
 *
 * 🔴 **Each one says what the LEDGER holds and never who must move.** *"Nobody has"* rather than
 * *"you have not"*: a permission can be answered by any person at the machine, and a question
 * routed to a parent can become a person's at an escalation without the work changing.
 */
export const WAITING_STANDS_FOR: Readonly<Record<TaskWait, string>> = {
  'waiting-on-an-answer': 'it asked about this and nobody has answered',
  'waiting-on-a-person': 'it raised something only a person can settle and nobody has',
  'waiting-on-a-worker': 'it handed work out and that work is still open',
  // ⚑ **D-016 · commit 6 · R3** — entered at a turn's end and left on any drive, a person's words
  // included: the ledger holds that nothing drove it since, and names nobody who must move.
  'waiting-on-the-person-who-asked':
    'its turn ended, and the person who asked for it has not written since',
  // ⚑ **F097** — the same shape: entered at the end of a turn a person's words opened, and left on
  // any drive; the ledger holds that a person wrote and nothing drove it since.
  'waiting-on-the-person-who-wrote':
    'a person wrote to it, its turn ended, and that person has not written since',
  'waiting-on-purpose': 'its status line marks it as waiting on purpose',
}

/**
 * ⚑ **D-017 · R8 — the wait of a conversation whose record could not be read**: nothing this read
 * saw is outstanding, and the answer that skipped it says so.
 */
export const NOTHING_IT_WAITS_ON: WhatAConversationIsWaitingOn = {
  answers: new Set(),
  aPerson: false,
  childrenOpen: new Set(),
}

/**
 * 🔴 **The one composition: a piece whose conversation is waiting on something reads which WAIT it
 * is in, and not {@link TaskState.stalled}** (603 as one wait, generalised by 609 · HO-091 §1 ·
 * HO-088 §5; per piece since D-016).
 *
 * ## ⛔ Compose ONCE, read many times — and the alternative was ruled out rather than skipped
 *
 * ⚑ **`HO-091` §1:** *"Compose once, above both folds. Every surface that reports a task's state
 * reads that one composition."* ⚠️ The shape it refused is one surface composing and another not:
 * *"The disagreement is certain, not hypothetical. One surface composes and one does not, so they
 * differ by construction"*.
 *
 * ⛔ **So this is not a helper a reader may choose.** Every surface in this app that reports a
 * piece's state calls it — ⚠️ **since `664`, and not before**: the receiver's line and the Team
 * forest read the raw fold until then (`D32`).
 *
 * ## 🔴 The PRECEDENCE, and it is held HERE so that no caller can hold it
 *
 * ⚑ **answer → person → worker**, and the order is derived rather than chosen:
 *
 *  1. ⛔ **An answer this piece is owed** — the reader of the row is exactly who owes it.
 *  2. ⚠️ **`aPerson` next**, because somebody must move and it is not the agent.
 *  3. ⚑ **An open child of THIS piece last**, because NOBODY must move — the work is simply out.
 *     ⛔ When two are true, the one worth saying is the one somebody can act on.
 *
 * 🔴 **A row carries one word and the others are not lost**: the question is still in
 * `list_questions`, the card is still in the person's queue, and the handed-out work is still on
 * the Work tab.
 *
 * ## ⚠️ Why it is here and not inside {@link derivePieces}
 *
 * ⛔ **`400`'s rule, at the fold's own `travelled` set:** *"Ids only: what became of each one is
 * `deriveRoutedRequests`' answer and this fold must not grow a second opinion about it."* ⚑ Whether
 * a question is still open IS that answer, and the same is true of a permission and of another
 * conversation's work. 🔴 **The join therefore lives above the fold, where every derivation is
 * already in hand.**
 *
 * ⚑ **D-016 · commit 6 · the folded waits are no such join** — `waiting-on-the-person-who-asked`
 * and (F097) `waiting-on-the-person-who-wrote` are the fold's own observations (a drive ending over
 * a row whose giver is a person; a turn a person's words opened ending), so {@link derivePieces}
 * writes them and this composition does not. ⚠️ **It reads over them all the same**: an answer
 * owed, a card a person owes or an open child of the piece is the more specific wait, and is said
 * instead — and F097's moment is then read by nobody ({@link PieceRow.answeredAPersonAt}); with
 * none, the folded wait stands.
 *
 * ## ⛔ Every OPEN state, and no exception for any of them
 *
 * ⚑ **{@link TASK_IS_OPEN} is the whole condition.** ⚠️ A rule that fired only on `stalled` would
 * leave a giver reading `working` about an owner waiting on the giver itself; one that fired only on
 * `working` would leave `turn_ended` standing over every one of the three. ⛔ **A closed piece is
 * never touched**: a question outlives the work it was about ({@link workNamed}'s own rule), and a
 * piece taken back or closed ends its questions in the same fold that reads them.
 *
 * ## 🔴 The stall fields are CLEARED, because the invariant is load-bearing
 *
 * ⛔ **{@link PieceRow.stalledBecause} is non-null if and only if the state is `stalled`** — held by
 * construction in {@link derivePieces}, read as a type guard by {@link stalledWithACause}, and
 * spelled again on {@link WorkReport.stalledBecause}. ⚑ A composed row that kept its cause would
 * break all three at once.
 *
 * 🔴 **That clearing is also what carries the rule into the notice paths for free.**
 * {@link stalledWithACause} answers `false` for a composed row, so any reader handed composed rows
 * stops owing a stall notice about work whose question, decision or child is outstanding — and the
 * notice MOVES to the link that actually stopped: the child's own row stalls, and whoever gave THAT
 * piece out is told.
 *
 * ## ⚑ D-016 · the worker arm is THIS piece's
 *
 * ⚠️ **Until D-016 a conversation's open hand-over held every task it held**, so one task's open
 * child silenced its siblings' stalls (design notes §4). ⛔ **Now only the piece a child hangs under
 * reads `waiting-on-a-worker`**, and a sibling whose turn ended with nothing out stalls and is
 * reported.
 *
 * ## ⚑ The lookup is handed in rather than reached for
 *
 * ⛔ **Which is what keeps this module free of a database**, and what lets one test plant two rows
 * against the same derivation a host reads a store for. ⚠️ **It is asked of
 * {@link PieceRow.owner}**, the conversation HOLDING the work, because all three facts are about the
 * conversation that has to move next; asking the giver would walk the edge the wrong way. ⚠️ **It
 * is asked only for OPEN rows**, so a conversation whose work has all finished costs no read at all.
 */
export function composeWhatEachPieceIsWaitingOn<
  T extends Pick<PieceRow, 'piece' | 'owner' | 'state'>,
>(
  pieces: readonly T[],
  /** ⛔ **Everything the conversation holding a row is waiting on** — one read per conversation. */
  outstandingFor: (sessionId: string) => WhatAConversationIsWaitingOn,
): readonly T[] {
  return pieces.map((piece) => {
    if (!TASK_IS_OPEN[piece.state]) return piece
    const outstanding = outstandingFor(piece.owner)
    // ⛔ **THIS row's question and THIS row's children** — see {@link whichWait}, which holds the
    // precedence for both readers.
    const wait = whichWait(
      outstanding.answers.has(piece.piece),
      outstanding.aPerson,
      outstanding.childrenOpen.has(piece.piece),
    )
    if (wait === null) return piece
    return { ...piece, state: wait, stalledBecause: null, stalledAt: null, stalledBy: null }
  })
}

/**
 * 🔴 **The PRECEDENCE, spelled ONCE and read by both projections of it** (621, `HO-095` §5.1).
 *
 * ⛔ **Two spellings of *answer beats person beats worker* is exactly the shape `HO-091` §1 refused
 * one layer up** (*"one surface composes and one does not, so they differ by construction"*), so the
 * ladder is here and each reader hands it the facts about its own SUBJECT.
 *
 * ## ⛔ The two keyed arms are the caller's question, and the middle one is not
 *
 * ⚑ **{@link WhatAConversationIsWaitingOn.answers} and {@link WhatAConversationIsWaitingOn.childrenOpen}
 * are SETS keyed by piece**, so each has two honest readings and they belong to different subjects:
 *
 *  - ⛔ **about ONE ROW** — `has(piece.piece)`, which is the most specific true statement about that
 *    row;
 *  - ⛔ **about the CONVERSATION** — `size > 0`, which is *it asked, or handed work out, and that is
 *    still open*. ⚠️ See {@link theWaitAConversationIsIn}.
 *
 * 🔴 **Neither reading is derivable from the other**, which is why the arms are PARAMETERS rather
 * than a branch on a nullable id. ⚑ **`aPerson` is already a conversation-wide boolean** and is read
 * identically by both.
 */
function whichWait(
  /** ⛔ **An answer is outstanding FOR THE SUBJECT THE CALLER IS ASKING ABOUT.** */
  anAnswerIsOutstanding: boolean,
  aPersonOwesSomething: boolean,
  /** ⛔ **Work handed out under THE CALLER'S SUBJECT is still open.** */
  aChildIsOpen: boolean,
): ConversationWait | null {
  return anAnswerIsOutstanding
    ? 'waiting-on-an-answer'
    : aPersonOwesSomething
      ? 'waiting-on-a-person'
      : aChildIsOpen
        ? 'waiting-on-a-worker'
        : null
}

/**
 * 🔴 **What ONE CONVERSATION is waiting on — the waits a conversation can be in
 * ({@link ConversationWait}), about the conversation itself rather than about a row it holds** (621,
 * `HO-095` §5.1 · `EXT-014` §5).
 *
 * ## ⛔ The hole this closes, measured rather than argued
 *
 * ⚠️ **`HO-095` §5.1:** *"BroBot's header, avatar and rail row read* Idle *while Task #1 was being
 * worked on by Ada."* ⛔ **Every fact needed to say otherwise was already folded** — ⚑ **and the only
 * PLACE the app could say it was a task row.** 🔴 A conversation a person started held no task row at
 * all, so the composition had nothing to write the wait onto and every agent-state surface read
 * `idle`. ⚠️ **It still holds no ROW since D-016**: its root is its own work, and a root is never a
 * row (R1). ⚑ **D-036 · the ONE state says the worker wait now**, of every conversation whatever
 * its depth, and names who holds the work (`agentStateOf`'s *waiting on <name>*). ⚠️ **So this —
 * the poll's `waiting` — has no reader in the app**: every row the host builds carries its
 * verdicts, which the window reads instead, and only a reading built without them (a test's
 * hand-made one) falls back to it.
 *
 * ## ⚠️ It answers a DIFFERENT question from the composition, and that is the whole point
 *
 * ⛔ **`621` §4.4 named the two and forbade conflating them**, and they stay two reads over one
 * source:
 *
 * | | |
 * |---|---|
 * | ⚑ **{@link composeWhatEachPieceIsWaitingOn}** | *is THIS PIECE OF WORK waiting on something* — a row's `state` |
 * | ⚑ **this** | *is THIS CONVERSATION waiting on something* — true of a conversation that holds no piece row at all |
 *
 * 🔴 **One field does NOT answer both**, which is
 * `widening-a-predicate-widens-every-question-its-field-answers` honoured rather than risked: a
 * conversation with one open piece waiting on an answer and a second waiting on nothing gets ONE
 * conversation-level word and TWO different row words, and both are true.
 *
 * ## ⛔ Why `size > 0` is the honest keyed arm
 *
 * ⚑ **A non-empty {@link WhatAConversationIsWaitingOn.answers} is *this conversation asked about
 * work it holds and nobody has answered*** — its root included, which `ask_question` counts as held
 * work — and a non-empty {@link WhatAConversationIsWaitingOn.childrenOpen} is *it handed work out
 * and that work is still open*: claims about the conversation, not about which row.
 *
 * ⛔ **`null` is a real answer and means *nothing this app has recorded is outstanding here*** —
 * never *we did not look*. ⚑ The caller that builds the {@link WhatAConversationIsWaitingOn} is
 * what decides whether a look happened, exactly as it does for the fold.
 */
export function theWaitAConversationIsIn(
  outstanding: WhatAConversationIsWaitingOn,
): ConversationWait | null {
  return whichWait(
    outstanding.answers.size > 0,
    outstanding.aPerson,
    outstanding.childrenOpen.size > 0,
  )
}
