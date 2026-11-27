import type { AskLedgerReference } from './ask-delivery-contracts'
import type { SendReceipt } from './tool-outcome'
import type { MoveOffer } from './move-contracts'
import type { ChannelRefusal, UserInputQuestion } from '@brobot2/runtime'

/** A file a to-do hands the person, kept as a resource of the piece the to-do is about. */
export interface ActionFile {
  readonly resource: string
  readonly name: string
}

/** What marks a question this app asked as a to-do for a person: the files handed with it. */
export interface ActionAsked {
  readonly files: readonly ActionFile[]
}

export type QuestionFiles = SendReceipt['attachments']

/**
 * 🔴 **Where a request this conversation raised was sent, and why** (394, HO-007 S4 + criterion 10).
 *
 * ## ⛔ It is written for BOTH destinations, and that is the point of it
 *
 * ⚠️ **The obvious implementation of criterion 10 is a filter that drops anything
 * permission-shaped at the channel boundary — and a filter justified by *"we never see permissions
 * here"* blinds the instrument that would show you one.** Once the gate is in, the evidence that
 * motivated it can no longer arrive, and the census reports zero forever, honestly, while being
 * wrong.
 *
 * ⚑ **So nothing is dropped and every arrival is recorded.** A request the channel admitted
 * carries `to: 'the-parent'`; one it refused carries `to: 'a-person'` and a {@link because} naming
 * which shape it was. ⚠️ **611 · and a third row exists now** — `to: 'a-person'` with no
 * `because`, which is an asker that ADDRESSED its question to the person (HO-088 §2). *"Has anything permission-shaped EVER arrived here?"* is then a fold over this
 * event type — see `questionsRoutedTo` and `deriveQuestions` — rather than a question the gate has
 * made unaskable.
 *
 * ## ⚠️ Only where there is a channel does anything travel
 *
 * ⛔ **A session nobody spawned has nowhere for a question to travel to**, so its permission cards
 * are not *"refused entry to the channel"* — there is no channel. ⚑ **D-017 · R19 — its requests are
 * a PERSON's, and since D-017 a row says so**: `to: 'a-person'` with no {@link parent}, and a
 * {@link because} only for a shape that could never have travelled. ⛔ Without it no host read could
 * see a card in a conversation no window holds — one a delivery started — and *Waiting on you* said
 * nothing needed the person while it waited on them.
 *
 * ## ⛔ In the ASKER's ledger, naming the parent as data
 *
 * ⚠️ **The same shape as {@link WorkGivenEvent}, and for its reason.** The row lives where the
 * thing it describes happened — the conversation that raised the request — and the other party is a
 * field, never a second row. Two halves of one fact are two things that can disagree.
 */
export interface RequestRoutedEvent {
  originalOpening?: AskLedgerReference
  type: 'request_routed'
  /**
   * ⛔ **The request's own id** — `permission_request.id` or `user_input_request.id`, whichever this
   * row is about. ⚠️ The provider minted it; nothing here invents one, so a reader can join this row
   * to the card it describes and to the {@link UserDecisionEvent} that ends it.
   */
  requestId: string
  /**
   * 🔴 **Who owes the answer — and since `611` it is a DECLARATION as often as a verdict**
   * (HO-088 §2).
   *
   * ⚠️ **This read: *"`the-parent` is the only value that means the question travelled; `a-person`
   * means the app left it exactly where it would have been with no channel at all."*** ⛔ The
   * second clause is false since `611`: an agent may address its question to the person through
   * `ask_question`, and the app then routes what it declared — nothing was left anywhere and no
   * channel refused anything.
   *
   * ⚑ **It is the only field that says where a request went**, which is why {@link whereItWent}
   * reads it rather than inferring the destination from {@link because}'s absence.
   *
   * 🔴 **D-009 · F012 — and `an-agent`: an agent the asker named, by its conversation id**, which
   * {@link parent} then carries — that field is who may answer, and for this arm it is the agent
   * named, not the asker's parent.
   */
  to: 'the-parent' | 'a-person' | 'an-agent'
  /**
   * 🔴 **Which shape stopped it — present only if {@link to} is `a-person`, and NOT for every such
   * row.**
   *
   * ⛔ **The *if and only if* held until `611` and one half of it is gone.** ⚠️ A `because` still
   * implies `to: 'a-person'`; a `to: 'a-person'` no longer implies a `because`, because
   * {@link WhereARequestWent}'s middle arm is a question an asker ADDRESSED there. ⚑ Every reader
   * that spelled *the parent's* as `because === undefined` had to be re-decided — see that union's
   * note, and `611`'s response for the census.
   *
   * ⛔ **One of `CHANNEL_REFUSALS`**, imported rather than restated so this row cannot describe a
   * classification the classifier does not make. ⚑ This is the field the instrument counts.
   */
  because?: ChannelRefusal
  /**
   * The conversation that spawned this one — **on both arms**.
   *
   * ⚠️ **Present even when the request went to a person**, deliberately: it is what makes the parent
   * able to ask about the request at all, and therefore what makes the refusal it meets at
   * `answer_question` a REACHABLE rail rather than a sentence nothing can trip. ⛔ A rail nothing
   * reaches passes vacuously.
   *
   * ⛔ **611 · ABSENT when the conversation that raised it has none** (HO-088 §3.2). ⚑ Two writers
   * produce it — `pass_question_up` from a top-level conversation, which is the last hop of
   * `HO-088` §6's chain and the one BroBot itself takes, and (⚑ D-017 · R19) the routing of a
   * provider's own request in a conversation nobody spawned — and `661`'s re-route copies it, absent
   * when the routing it repeats had none. ⚠️ **The argument above survives rather
   * than being relaxed**: there is no parent for the rail to be reachable BY, so the row omits the
   * field instead of naming a conversation that could then be handed somebody else's question.
   */
  parent?: string
}

/**
 * 🔴 **A worker asked the conversation that gave it work for a decision** (437, criterion 29).
 *
 * ## ⛔ Why this is not a `user_input_request`, which is the row it stands beside
 *
 * ⚠️ **`user_input_request` is the PROVIDER's**, and this app may not author one. The two
 * app-authored doors — `RuntimeHost.recordOurs` and `publishOurs` — take a closed union that has
 * never contained a provider event type, and widening it so the app could write one would make
 * *"the model asked"* and *"the app asked"* one sentence. ⛔ **`437` needed the same three values a
 * question is made of and wrote its own row rather than borrowing that one.**
 *
 * ⚑ **`SessionStore.questionsRaisedIn` reads BOTH**, which is what lets `list_questions` render the
 * words for either origin with one renderer ({@link RuntimeHost.questionsWaitingOn} →
 * `questionText`). ⚠️ The reader does not care which produced it; the LEDGER still says, because
 * the two rows have different types.
 *
 * ## 🔴 It carries the piece, and it is the one question row that does
 *
 * ⛔ **A provider-raised question names no piece** — `derivePieces` says so in as many words
 * (*"which of the pieces it holds a MODEL-raised question was about is not a fact the ledger
 * contains"*),
 * which is why `PieceRow.questionLostAtRestart` has to be true of every open piece rather than of
 * one. ⚑ **This row does contain it**, because the verb that writes it took a piece and derived its
 * destination from that edge — so a question raised through `ask_question` is joinable to the work
 * it is about and a provider-raised one is not. ⚠️ **That asymmetry is real and it is not repaired
 * here**, and `questions.ts`' `WorkInHand` note says so.
 *
 * ⚑ **474 · the asymmetry is SAID rather than flattened** (`463` F4). `questions.ts`' `AboutWork`
 * gives the two origins two different sentences, so a reader can tell *this app never recorded it*
 * from *the asker named it* — and from *the asker named it and this read could not follow it*,
 * which is the third state a repair has to leave room for.
 */
export interface QuestionAskedEvent {
  files?: QuestionFiles
  move?: MoveOffer
  /** It asks a person to do something rather than answer (`request_action`), with these files. */
  action?: ActionAsked
  type: 'question_asked'
  /**
   * ⛔ **The app's own request id, and the ONLY id in this app that a provider did not mint.**
   *
   * ⚠️ It is spelled `req_<uuid>` so it cannot collide with either provider's numbering, and it is
   * the id {@link RequestRoutedEvent.requestId} then carries, the id a parent quotes to
   * `answer_question`, and the id {@link UserDecisionEvent.requestId} closes. ⚑ One value, four
   * rows, so the join is the same one a provider-raised question already supports.
   */
  requestId: string
  /**
   * 🔴 **The piece this question is about** — one the asker holds, named or inferred and already
   * checked against what it holds by the time this is written (D-016; a task id until then, under
   * another key nothing reads). ⚑ The root counts as held work.
   *
   * ⛔ **611 · OPTIONAL, and the absence has two producers.** ⚠️ A question PASSED UP names no piece
   * of the passer's (HO-088 §3.2): the work is the ORIGINAL asker's, and naming it here would be a
   * reference this ledger's own pieces can never resolve — `AboutWork`'s *"named work
   * nothing answers to"* arm, manufactured by this app rather than met; ⚑ {@link passedUpFrom} is the
   * join that does hold. ⚑ And a question to another AGENT may name none: a question about no piece
   * holds no piece (it is not in `openQuestionsByWork`).
   */
  piece?: string
  /** ⚑ **D-016 · that piece's label**, so a surface names it without walking the tree — present only beside {@link piece}. */
  label?: string
  /**
   * 🔴 **611 · the question this one is CARRYING, when it was passed up** (HO-088 §3.2) — the
   * request id of the row whose words {@link prompt} repeats.
   *
   * ## ⛔ It is what makes *the original words* checkable rather than promised
   *
   * ⚠️ **`pass_question_up` advertises no question TEXT.** The words are read out of the original
   * asker's own ledger and written here verbatim, so *"a question reworded at every hop arrives as
   * something nobody asked"* is prevented by there being no field to reword it in — the same
   * device `REPLY_ADDRESSING_KEYS` is for an addressee. ⚑ This field is what lets a reader check
   * the claim against the row it was copied from.
   *
   * ⚠️ **Absent on a question an agent raised itself**, which is every row `393` through `608`
   * wrote and every `ask_question` call.
   */
  passedUpFrom?: string
  /**
   * 🔴 **611 · what the conversation that passed it on added** (HO-088 §3.1) — and it is a separate
   * field for the same reason it is a separate paragraph in {@link questionText}.
   *
   * ⛔ **The PO: *"The parent MAY add context; it may NOT replace the question."*** ⚠️ Merging it
   * into {@link prompt} would make the two indistinguishable one hop later, and a reader three hops
   * down could not tell the asker's words from three parents' commentary. ⚑ Absent is *it added
   * nothing*, which is the ordinary case.
   */
  context?: string
  /**
   * The worker's own words, verbatim. Nothing here shortens or rewrites them.
   *
   * ⛔ **611 · on a passed-up row these are the ORIGINAL asker's words**, copied from that row,
   * with the passer's own context BESIDE them rather than instead of them — see
   * {@link RuntimeHost.passQuestionUp} for where the two are joined and why the join is there and
   * not in the model's hands.
   */
  prompt: string
  /**
   * ⛔ **The parts, in the shape `answer_question` already takes.** ⚑ `437` renders exactly one,
   * because the verb asks one question — but the field is a list rather than a string so the reader
   * that renders a provider's several and this one's single are the SAME function.
   */
  questions: readonly UserInputQuestion[]
}

/**
 * 🔴 **A request this conversation raised was still open when the app that was running it stopped**
 * (396, HO-007 S6) — the ending `394` measured and could not write.
 *
 * ## ⛔ The gap it closes: the ledger cannot tell a live wait from a dead one
 *
 * `deriveRoutedRequests`' own note says it, and `394` shipped with it: **`open` means *nothing has
 * ended it in the ledger*, not *somebody is still waiting*.** ⚠️ A provider's pending request lives
 * in the provider's process, and a crash takes it with it while writing nothing — so the bytes of an
 * app that is running and holding a request are the bytes of an app that died holding one. ⛔ **No
 * function over the ledger can separate them**, which is why the repair is a WRITE.
 *
 * ## ⚑ Written by ONE writer, at the ONE moment the difference is knowable
 *
 * `SessionStore.settleStrandedRequests`, from `RuntimeHost`'s constructor, beside
 * `settleStrandedMessages` and `settleOrphanRuns` and for their reason: **at construction nothing is
 * running**, so a request this app still reads as open belongs to a run that ended without saying
 * so. ⛔ **Never a timer.** *A timeout decides that silence means failure after N seconds — a guess
 * dressed as a fact* (`396` §4); this decides nothing, it records what a launch can see.
 *
 * ⚠️ **`running` is honoured**, so a second host in one process never writes this for a request the
 * first is still holding — `settleOrphanRuns`' rule, third venue.
 *
 * ## ⛔ Why it is not a `user_decision` and not a `request_resolved`
 *
 * ⚠️ **Neither would be true.** `user_decision` says somebody settled it; nobody did.
 * `request_resolved` is defined in `packages/runtime/src/events.ts` as *"resolved or cleared by the
 * PROVIDER, not by this app"*, and writing it here would make this app claim a provider act. ⚑ The
 * row this app may write is the one that says what this app knows: **it stopped, and this was still
 * waiting.**
 */
export interface RequestStrandedEvent {
  type: 'request_stranded'
  /**
   * ⛔ **The request's own id** — the same id {@link RequestRoutedEvent.requestId} carries, so the
   * fold closes the row it opened. ⚠️ Never the provider's own spelling of a resolution: this event
   * exists precisely because the provider never got to send one.
   */
  requestId: string
}

/**
 * 🔴 **A request this conversation raised was thrown away when its work was stopped** (397,
 * HO-007 S6) — the residue `396` §7 reported and did not fix.
 *
 * ## ⛔ The gap it closes: an interruption settles every card and writes nothing
 *
 * ⚠️ **Both adapters call `settleRequests()` inside `interrupt()`**, on the line after
 * `requestInterrupt()`, and `RequestBroker.settleAll` safe-rejects every pending request: a
 * permission resolves `{outcome:'deny'}` and a question `{kind:'reject'}`. ⛔ **No `user_decision`,
 * no `request_resolved`, no row of any kind** — so the derived request went on reading `open` while
 * the provider had already been told *no* on somebody's behalf.
 *
 * ⚑ **`396` did not leave it stale, it left it MISLABELLED.** A row still open at the next launch is
 * closed `stranded` by `SessionStore.settleStrandedRequests` — *the app had stopped* — and the app
 * had not: somebody pressed Stop and the app kept running.
 *
 * ## ⚠️ Why it is not any row that already exists
 *
 * ⛔ **Not `user_decision`.** That says somebody DECIDED. The safe-reject is the socket being given
 * an answer because it needs one; recording it as a rejection is HO-005 Q2 written into the ledger —
 * *"an agent answering another agent's permission prompt is the kill switch with extra steps"*.
 *
 * ⛔ **Not `request_resolved`.** `packages/runtime/src/events.ts` defines it as *"resolved or cleared
 * by the PROVIDER, not by this app"*, and this is the app.
 *
 * ⛔ **Not {@link WorkInterruptedEvent} folded twice.** That row was written by `end_agent` as
 * well (until D-017), whose teardown stopped the conversation — and a question that died with its
 * process is `abandoned`, because that is the fact a reader must act on. ⚑ Two acts, two rows: *the
 * work was asked to stop* and *this request went with it* are not the same statement.
 *
 * ## 🔴 One writer, and it is the one path to the provider
 *
 * `RuntimeHost.askTheWorkToStop` — the only caller of `SessionHandle.interrupt()` — writes
 * {@link WorkInterruptedEvent} and then one of these per still-open request, in the same synchronous
 * stretch and **before the provider is asked**. ⛔ Codex's `interrupt()` awaits the answer to its
 * own `turn/interrupt` request, unbounded (709), so a row written afterwards would never exist on
 * that provider.
 *
 * ⚠️ **One per REQUEST and not one for the conversation.** `settleAll` kills them one at a time and
 * the fold closes them one at a time; a single summary row would record an act the ledger could then
 * not enumerate.
 *
 * ⚑ **What happened and WHO did it are neighbouring rows, never one word.** *Folding them into one
 * vocabulary is how "it was stopped" comes to imply "a person did it"* (`how-work-stopped.ts`), and
 * that false sentence is what `395` spent a dispatch removing.
 */
export interface RequestInterruptedEvent {
  type: 'request_interrupted'
  /**
   * ⛔ **The request's own id** — the same id {@link RequestRoutedEvent.requestId} carries, so the
   * fold closes the row it opened. ⚠️ Never the provider's spelling of a resolution: this event
   * exists because this app ended the request and the provider was merely told.
   */
  requestId: string
}

/**
 * 🔴 **D-009 · F012 — the asker withdrew a question it asked** (`withdraw_question`), written into
 * the ASKER's ledger beside the `request_routed` it closes. ⚑ The fold's `withdrawn`, which is what
 * a provider withdrawing its own request already reads — the asker's side ended it, either way.
 */
export interface QuestionWithdrawnEvent {
  type: 'question_withdrawn'
  /** ⛔ {@link RequestRoutedEvent.requestId}'s spelling, so the fold closes the row it opened. */
  requestId: string
}

/**
 * A question this conversation passed up ended because the piece the question it carried was about
 * ended — handed back, taken back or closed — as that question did. ⚑ Written by this app into the
 * ledger of the conversation that passed it up.
 */
export interface QuestionEndedWithItsPieceEvent {
  type: 'question_ended_with_its_piece'
  /** ⛔ {@link RequestRoutedEvent.requestId}'s spelling, so the fold closes the row it opened. */
  requestId: string
  /** How the piece ended, as the question it carried ended. */
  ending: 'work-replied' | 'work-withdrawn' | 'work-closed'
}

/**
 * 🔴 **D-009 · F012 — the conversation a question was addressed to ended without answering it**
 * (ruling 5: *"if the recipient's conversation ends without answering, the asker is told and the
 * question closes"*), written into the ASKER's ledger. ⛔ A quit is not an ending — a conversation
 * a quit leaves open still owes its answer — so only a real ending writes one.
 */
export interface QuestionRecipientEndedEvent {
  type: 'question_recipient_ended'
  /** ⛔ {@link RequestRoutedEvent.requestId}'s spelling, so the fold closes the row it opened. */
  requestId: string
  /** The conversation that ended — the one the routing named as who answers. */
  recipient: string
}

/**
 * 🔴 **A question nobody answered in time is now a person's to answer** (398, HO-007 S4 +
 * criterion 11).
 *
 * ⚠️ **`591` read that headline against HO-082 §2 and kept it, with this clause** (relay 1): *in
 * time* is the ESCALATION window and nothing else, and it decides who is TOLD — never who may
 * answer. ⛔ **No elapsed time ends a question**, so a reader who stops at the line above must not
 * take it to mean the parent's chance has passed; the section directly below has said the opposite
 * since `398` and is now the whole of the rule rather than most of it.
 *
 * ## ⛔ It is not an ending, and that is the whole shape of it
 *
 * ⚠️ **HO-007 S4: *"Unanswered past a timeout, it escalates to the human."*** ⛔ **Escalating does
 * not un-ask the original.** The parent may still answer, the card is still open on the child, and
 * the request is still `open` — so this writes no state and closes nothing. ⚑ *Has this ended?* and
 * *has this been escalated?* are two questions, and `395`'s ruling is that folding two questions into
 * one vocabulary is how a word comes to imply something nobody said. The first is
 * {@link RoutedRequest.state}; the second is {@link RoutedRequest.escalatedAt}.
 *
 * ⚠️ **So the race this creates is settled by a door that already exists.** Whichever answer lands
 * first writes {@link UserDecisionEvent} and closes the row; the second meets `admitAnswer`'s
 * `question-has-already-ended` carrying the state it ended in. ⛔ There is no window in which two
 * answers are both taken, because there is no second door — a person answers the card on the child
 * through `respondUserInput` and a parent answers through `answer_question`, and both write that one
 * row.
 *
 * ## 🔴 Knowledge escalates; authority does not
 *
 * ⛔ **A permission can never travel this path**, and it is structural rather than checked: only a
 * request that was routed `to: 'the-parent'` has a parent to be unanswered BY, and a
 * permission-shaped one never left the child — `394` recorded it on
 * {@link WhereARequestWent}'s refused arm precisely so the refusal stays visible. ⚑ Escalating one would be this app inventing a
 * hand-off it had already refused (HO-005 §2 Q2).
 *
 * ## 🔴 612 · NOTHING WRITES THIS ROW ANY MORE (HO-088 §3.1)
 *
 * ⛔ **The deadline that produced it is gone**, and with it `ESCALATION_WINDOW_MS`, the sweep that
 * asked what was due and the timer that armed the look. ⚑ **The TYPE stays because the LEDGER
 * does**: rows written before `612` are real, each one a question a person really was told about,
 * and a reader that could not parse them would delete answerable work from a person's queue.
 * ⚠️ `142`'s rule — nothing is deleted — reaching a wire contract.
 *
 * ⚑ **It was 30,000 ms from {@link RequestRoutedEvent}'s own recorded time** — `353`'s
 * measurement, filed in `00-slice4-measurements.md` §2, at 1.80× the largest turn in its sample
 * and reported there as a floor rather than a tail study.
 *
 * ⚠️ **It was the last deadline in the app, and it survived one withdrawal before this one.** `398`
 * shipped a second — a silence window over a working child — and HO-018 §2.2 took it on the ground
 * that *"an idle timeout on a WORKING child is the guess"*; this one survived because it was not
 * measuring silence. 🔴 **`HO-088` §3.1 took it on a different ground and a stronger one**: the row
 * says a PARENT did not answer, and the app never observed that — it observed a window passing.
 *
 * > ⚑ **A parent answers the question, or passes it up. Both are deliberate. Neither is a
 * > timeout.**
 *
 * ⛔ **What takes its place is `611`'s `pass_question_up`** (HO-088 §3.2) — which writes a
 * {@link RequestRoutedEvent} and a {@link QuestionAskedEvent} in the passer's own ledger, not one
 * of these.
 */
export interface RequestEscalatedEvent {
  type: 'request_escalated'
  /** The request's own id — the same one {@link RequestRoutedEvent.requestId} opened the row with. */
  requestId: string
}
