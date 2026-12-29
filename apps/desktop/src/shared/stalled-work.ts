import { givenByAConversation } from './given-by-a-conversation'
import type { PieceRow, TaskStallCause } from './task-contracts'
import type { WhoStoppedIt } from './who-did-it'

/**
 * ⛔ **One sentence per cause, and each one names the EVENT rather than a conclusion** (400).
 *
 * ⚠️ **A closed record keyed by {@link TaskStallCause}**, so a fourth cause cannot be added without
 * somebody deciding what a parent is told about it — the shape `an-unenumerated-state-counts-as-
 * success` exists to force, applied to the sentence rather than to the state.
 *
 * ⚑ **It lives in `shared/` since `406`, and the move is the rule it already carried.** `400` wrote
 * *"one table and two callers, never two tables"* with `undrivenWorkText` and `list_tasks` as the
 * two; `406` adds a third — the row a PERSON reads in the conversation that gave the work — and
 * the renderer cannot import `main/`. ⛔ Duplicating five sentences into the renderer instead is
 * `169` §1's hazard, and the copy that drifts is always the one further from the thing it is about.
 *
 * ## 🔴 624 · `turn_ended` said one thing too many, and `614` is what made it visible
 *
 * ⛔ **It read *its turn ended and it replied nothing*, and `undrivenWorkText` then QUOTED what
 * the agent had said** — `HO-095` §5.2: *"The stall report contradicts itself. It says 'its turn
 * ended and it replied nothing' and then quotes what the agent replied."* ⚠️ Both halves were
 * written honestly: *replied* meant `reply_to_parent`, which really had not been called. ⛔ **A
 * person does not read it that way and neither does a model** — it is the app's word for one tool
 * beside the agent's own prose, and `HO-095` §3 traces what the pair cost: a false stall woke
 * BroBot, took a turn to disprove, and ended with a FALSE LESSON written to its permanent memory.
 *
 * ⚑ **The replacement is a decomposition and not a rewording:** *the turn ended with the
 * task still open, and here is the last thing it said.* 🔴 **Two facts, both true, neither
 * implying the other** — the first is this entry, the second is the last exchange (`exchangePreviewLines` since D-012), and the
 * line that used to fold them into one claim is gone.
 *
 * ⚠️ **The other four are unchanged and were never this shape.** Each of them names an event this
 * app observed — a turn stopped, a restart, a message never sent, a replacement — and none of them
 * says anything about what the agent did or did not SAY.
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

/**
 * ⚑ **The same sentence without its full stop, for a line that is already a list item** (400).
 *
 * ⛔ **One table and THREE callers, never three tables.** `list_tasks` renders the cause beside the
 * state, `undrivenWorkText` renders it in the message a parent is pushed, and `406`'s work row
 * renders it under the state word a person reads; two spellings of one observation is how a parent
 * comes to read two different accounts of one event.
 */
export function undrivenSentence(cause: TaskStallCause): string {
  return UNDRIVEN_SENTENCES[cause].replace(/\.$/, '')
}

/** Whether the app's own end stalled it, whatever it says of going on. */
export function aRestartStalledIt(cause: TaskStallCause | null): boolean {
  return cause === 'app_restarted' || cause === 'cut_off_in_a_row'
}

/**
 * 🔴 **`720` · R72 — the stall causes an ASK to stop can ride beside**, as a closed record so a sixth
 * cause cannot be added without somebody deciding whether an ask reaches it.
 *
 * ⚑ **The ruling** (`709` F-2): *"A turn asked to stop that the provider completed anyway stalls with
 * the provider's word AND the one who asked (R43's two facts)."* ⛔ Until `720` only
 * `turn_interrupted` carried the ask, so a turn somebody asked to stop that Codex completed anyway
 * (`probe:codex-early-interrupt`, `709`) stalled `turn_ended` naming nobody — while
 * `howWorkStopped`, reading the same rows, said who asked.
 *
 * ⚠️ **The CAUSE is still the `turn` row's word** — the provider's, or this app's where that row
 * carries `wordOf: 'this-app'` (`720`, R71: a Claude Stop after its receipt, a Close). `turn_ended`
 * stays `turn_ended`; what rides beside it is who ASKED, never who stopped it — and the words that
 * carry it say so (`theStallAndItsAsk` in `reply-rails.ts`).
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
 * 🔴 **D-005 · F019 — the stalls its owner starting to run again ends**, as a closed record so a
 * sixth cause cannot be added without somebody deciding.
 *
 * ⛔ **Measured (F019, 2026-09-25):** an owner waits on its helpers, its turn ends, and its work is
 * read `waiting-on-a-worker`. The last helper's task closes BEFORE its reply reaches the owner, so the
 * owner's work read `stalled` again — and the reply starting the owner's next turn pushed its giver
 * *"not being worked on"* at the one moment it demonstrably was, and the work read `stalled` until
 * the owner replied.
 *
 * ⚑ **A turn starting on the owner is a row in its OWN ledger** — `user_turn`, or the `status:
 * working` that precedes it on Claude and is the notice's trigger there — so the work goes back to
 * `working` there. ⚠️ **Only where the owner already HOLDS the work**: a turn ended or stopped with it
 * open, or a restart while it was open. ⛔ Not a message that never went out (the owner never got
 * the work, so its turn is not about it).
 *
 * 🔴 **D-016 · commit 6 · R4 — and only the piece that turn is about**: the piece its row names, or
 * every open piece when it names none ({@link UserTurnEvent.drives}); a `status: working` whose
 * turn's row has not come yet counts as naming none until it does. ⚑ A piece a person gave that
 * waits on them is driven the same way — it is no stall, so this table is not asked for it.
 *
 * ⚑ **Its own ledger says so two more ways** ({@link derivePieces}): its own status line on a piece,
 * written while it runs, drives that piece; and a turn an interrupt made room for goes back to what
 * the interrupt cut once its owner has answered what the turn was started for — provisionally, so
 * a drive that ends with nothing naming it again leaves the earlier stall standing.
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
 * 🔴 **F097 · the endings on which a turn a person's own words opened leaves a piece a conversation
 * gave waiting on that person** (`waiting-on-the-person-who-wrote`) rather than stalled — as a
 * closed record, so a new cause cannot be added without somebody deciding.
 *
 * ⚑ **Only the turn ending on its own**: its provider finished it, and nobody asked it to stop (the
 * fold asks that beside this). The owner answered the person who wrote to it, and the next move is
 * theirs. ⛔ **Every other ending is a fact the giver is owed**, so it stalls as it always did: a
 * stop, a usage limit, a refused sign-in, background work its conversation's end took — and the
 * causes no turn ends on at all (a launch, a message never sent, a replacement).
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
 * 🔴 **Work that has stopped with nobody left to tell** (557, HO-018 §2.1 · criterion 4).
 *
 * ## ⛔ The half of criterion 4's amendment that had no mechanism
 *
 * ⚠️ **HO-018 §2.1 amended criterion 4 to a PROPERTY: *nobody waits forever in silence*** — *"mark
 * it `stalled` immediately, no timer, and push it to the parent."* ⛔ `400` and `404` built the
 * push, and `555` §3.1 measured what it cannot reach: `RuntimeHost.tellIfNobodyHasYet` returns
 * unless the conversation that gave the work is LIVE in this host at that moment, **and HO-018
 * §2.2 removed the timeout, so there is no sweep and no deadline**. ⚑ A parent that is never
 * relaunched is never told by anything, and no person is ever told at all.
 *
 * 🔴 **So the property loses its subject.** *Nobody waits forever in silence* is a claim about
 * somebody being told, and when the only recipient the mechanism knows about was never reached the
 * sentence is false with nothing red. ⛔ **The repair is not a second detector**: the stall is
 * already a fact on the row, permanent, named and derived from the ledger. ⚑ **It is a second
 * RECIPIENT** — the person — admitted exactly where the first one holds no receipt, which is the
 * one durable fact that says an agent was successfully told.
 *
 * ## ⚠️ What a row of this is, and what it is not
 *
 * ⛔ **It is not a request, it has no card and nobody is blocked on an answer to it.** The
 * conversation holding the work is idle; the work is simply not being driven and the conversation
 * that gave it out has not been told. ⚑ That is why this is carried BESIDE a person's queue rather
 * than as a row in it — see `persons-queue.ts`' `stalledWorkView` for the table that decides it.
 *
 * ⚠️ **Every field is copied off a `PieceRow` the fold already derived**, except the names — the
 * owner's, the giver's and, since `729`, an agent asker's ({@link StalledWork.askedToStop}) —
 * which are composed main-side for `PersonsQuestion`'s reason: a renderer cannot turn a
 * `sess_<uuid>` into a word, and `agentIdentities()` is re-read at mount and after a launch only.
 * ⚑ **All three are identity names since `732`** (R41) — the owner and the giver were folders — and
 * since D-016 · commit 7 the asker's name also says the piece it owns (R3).
 *
 * ⛔ **Never a root** (D-016 · R1): a root's state is its conversation's, and no giver waits on it.
 * ⛔ **And never a piece a person gave** (D-016 · commit 6): nobody could be told, and the person
 * who asked reads its row (`aStallItsGiverCanBeToldOf` in `tasks.ts`).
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
  /**
   * What the AGENT holding it is called, in a sentence a person reads —
   * `RuntimeHost.whatToCallTheConversation`, the identity's name (R41).
   *
   * 🔴 **732 · `729` F-1 — its folder until now** (`nameForAPerson`, `398`): in the default folder
   * the band read *"…with brobot-workspace is not being worked on, and brobot-workspace — which gave
   * it out — …"*. ⚑ Read per look, so a rename is the next look's word.
   */
  readonly ownerName: string
  /**
   * 🔴 **The conversation that GAVE the work out — the one nobody could tell** — `PieceRow.giver`.
   *
   * ⛔ **Read off the row and never looked up**, which is `tellIfNobodyHasYet`'s own rule: a giver
   * that has since been replaced or stopped is still the conversation that gave it out.
   */
  readonly giver: string
  /** What the giver is called in a sentence a person reads — {@link ownerName}'s naming (`732`). */
  readonly giverName: string
  /**
   * ⛔ **What the engine OBSERVED stopped it** — `PieceRow.stalledBecause`, which is non-null if and
   * only if the state is `stalled` and is therefore never optional here.
   */
  readonly because: TaskStallCause
  /**
   * 🔴 **729 · `725` draw 9 (GAP-M3) — who ASKED the turn to stop, when anybody did** —
   * `PieceRow.stalledBy`, with the asker NAMED for a person; `null` when nobody asked — ⚠️ and `null`
   * when the row's cause is one an ask does not ride on (`AN_ASK_RIDES_ON`).
   *
   * ⛔ **Until `729` the band could not say it**: `stalledWorkForAPerson` copied ten fields off a row
   * that carried the ask and dropped that one (`725` §1.9) — while the notice pushed to the giver and
   * `list_tasks`' line both said it (`720`, R72).
   *
   * ⚑ **An ASK, never an ending** (`720` F-D, R82's reading): the provider may have finished the turn
   * anyway ({@link because} `turn_ended`) — the same two facts `theStallAndItsAsk` says to a model.
   * ⚠️ The words are the renderer's; `stoppedBy(by, askerName)` is the phrasing every surface shares.
   */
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
  /**
   * 🔴 **The asking conversation, named by its agent and the piece it owns** (D-016 · commit 7 · R3)
   * — `RuntimeHost.nameByItsWork`: `Ada (the owner of W1.2 · Build the pages)`, or the agent's name
   * alone when it holds no piece. The agent's name is the identity's (R41: *"every
   * identity a person reads is NAMED, never by slug"*): its name, or its folded slug when nobody has
   * named it, or `an agent this app cannot name`. `null` when {@link asker} is. ⛔ Never the id
   * (`HO-095` §5.3).
   *
   * ⚑ **The piece is what {@link StalledWork.ownerName}'s naming leaves out**: the owner and the
   * giver are named beside the piece this row is about, which has one of each, while the asker can
   * be any of one agent's conversations. ⚠️ Until `732` (`729` F-1) all three read the
   * conversation's FOLDER (`nameForAPerson`, `398`), which every agent working in one folder shares.
   */
  readonly askerName: string | null
}

/**
 * ⛔ **One piece of work, as the band renders on** — the piece id and nothing else.
 *
 * ⚠️ **Unlike a person's queue row, which is `sessionId:requestId`**, a piece id is minted by this
 * app and is unique across every conversation, so a second component would be a second spelling of
 * one fact. ⚑ It is a function rather than the bare field for `providerLimitKey`'s reason: what
 * *one row* means is a decision, and a decision has a place.
 */
export const stalledWorkKey = (work: StalledWork): string => work.piece

/*
 * ⛔ **697 · `672` H2 — `stalledWorkSays` is gone.** The consequence line moved to the renderer as
 * `persons-queue.ts`' `stalledWorkLead` in `672`, where it can name the piece the card's way; this
 * copy kept a third name for one piece and had no product caller left. ⚑ The OBSERVATION stays here:
 * {@link stalledWorkSaid}.
 */

/**
 * ⛔ **What the engine observed, in the app's ONE set of words for it** — `UNDRIVEN_SENTENCES`
 * through `undrivenSentence`, capitalised for a line of its own.
 *
 * ⚑ **A fourth caller of that table and not a fourth table** (400's rule, carried): `list_tasks`
 * renders the cause beside the state, `undrivenWorkText` renders it in the message a parent is
 * pushed, `406`'s work row renders it under the state word — and a person reading this band and a
 * parent reading its notice must not be given two accounts of one event.
 */
export function stalledWorkSaid(work: StalledWork): string {
  const said = undrivenSentence(work.because)
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}.`
}

/**
 * 🔴 **Is this work stopped, and did the engine say what it observed?** (557)
 *
 * ⚑ **D-016 · commit 6 · its two readers ask it through {@link aStallItsGiverCanBeToldOf}** — the
 * agent's notice and the person's band — which adds that a CONVERSATION gave the piece; the
 * argument that those two are complements is carried there.
 *
 * ## ⚠️ The second clause is the fold's own invariant, carried rather than re-decided
 *
 * ⛔ **{@link PieceRow.stalledBecause} is non-null if and only if {@link PieceRow.state} is
 * `stalled`** — `derivePieces` cannot write the state and the cause independently — so this reads
 * as a narrowing that can never fire. ⚑ **It is a TYPE GUARD rather than a check**: what it buys is
 * that neither reader needs a non-null assertion to hand the cause on, and a `!` is how an
 * invariant becomes a claim nothing checks.
 */
export function stalledWithACause<T extends Pick<PieceRow, 'state' | 'stalledBecause'>>(
  piece: T,
): piece is T & { readonly stalledBecause: TaskStallCause } {
  return piece.state === 'stalled' && piece.stalledBecause !== null
}

/**
 * 🔴 **D-016 · commit 6 · R3 — a stall its giver can be told of: stalled with a cause, and given by
 * a CONVERSATION** — the one predicate both recipients are admitted by (557's, widened), so they
 * stay complements. ⛔ A piece a person gave is left out of both, whatever stalled it: nobody could
 * be told, and the person who asked reads its row.
 *
 * ## ⛔ Why it is a function and not two comparisons written twice
 *
 * ⚠️ **There are TWO readers of *this work has stalled and nobody has been told***:
 * `RuntimeHost.tellIfNobodyHasYet` decides whether an AGENT is owed a notice, and
 * `SessionStore.stalledWorkNobodyWasToldAbout` decides whether a PERSON is. ⛔ **They must be
 * complements of each other and never overlap** — HO-062 §2's row promises the work *stalls and the
 * parent is told*, and a person told about work an agent was successfully told about is `452`
 * §5.1's queue of things already handled.
 *
 * ⚑ **One derivation is what makes the complement provable**: a mutation on this line takes both
 * arms down, which is the measurement that they are one rule and not two that happen to agree.
 *
 * ## 🔴 603/609 · both arms are handed COMPOSED rows, and that is what keeps them complements
 *
 * ⛔ **A task whose conversation is waiting on something reads a {@link TaskWait}, which carries no
 * cause**, so this predicate answers `false` for it and NEITHER recipient is owed a notice — the
 * parent is not told *its turn ended with this work still open* about a child waiting on the
 * parent itself, on a person, or on a worker of its own, and a person does not collect a row
 * about it.
 * ⚑ Neither reader needed a new condition: {@link composeWhatEachPieceIsWaitingOn} clears the cause
 * with the state, which is {@link stalledWithACause}'s invariant doing the work.
 *
 * ⚠️ **609 widened the population this excludes, and that is a behaviour change rather than a
 * tidy-up.** ⛔ Work whose giver is waiting on a person or on a worker used to reach both readers
 * as `stalled`/`turn_ended`. 🔴 **The notice is not lost — it moves to the link that actually
 * stopped**, because the child's own row still stalls and whoever gave THAT work out is still
 * told.
 *
 * ⚠️ **Composing ONE arm would have broken the property this docblock names.** `RuntimeHost`
 * composes at both of its triggers and `SessionStore.stalledWorkNobodyWasToldAbout` at its walk;
 * a dispatch that moved only the agent's half would leave the two reading different populations
 * of the same ledgers.
 */
export function aStallItsGiverCanBeToldOf<
  T extends Pick<PieceRow, 'state' | 'stalledBecause' | 'giver'>,
>(piece: T): piece is T & { readonly giver: string; readonly stalledBecause: TaskStallCause } {
  return stalledWithACause(piece) && givenByAConversation(piece)
}
