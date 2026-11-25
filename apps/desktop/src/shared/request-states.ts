export type RequestState = (typeof REQUEST_STATES)[number]

/**
 * Every state a routed request can be in, as data.
 *
 * ⛔ **A closed list because {@link REQUEST_IS_OPEN} is keyed by it**, so another cannot be added
 * without deciding whether it is still somebody's to answer. ⚠️ **The rule is stated without a
 * COUNT**, which `396` is the reason for: it said *"a seventh"* while there were six, and adding one
 * would have left a sentence that is arithmetically wrong and reads as though it were checked.
 */
export const REQUEST_STATES = [
  /** Nothing in this ledger has ended it. */
  'open',
  /** A person or the parent sent an answer. */
  'answered',
  /** A person or the parent declined to answer — the protocol-safe default, which is not an error. */
  'rejected',
  /**
   * ⚠️ **A permission outcome settled it** — `allow`, `deny`, `allow_for_session`,
   * `allow_all_for_session` or `cancel`. ⛔ Not folded into `answered`: what happened is that
   * somebody exercised authority, and a row that called that *answering a question* would be this
   * app's own vocabulary contradicting criterion 10.
   */
  'decided',
  /** The provider withdrew it — `request_resolved`, which `051` added for exactly this. */
  'withdrawn',
  /**
   * The conversation ended with it still open.
   *
   * ⚑ **D-017 · R4 — only a provider's own request, from a launch that wrote `launched` on**: a
   * question this app asked outlives the stop. ⚠️ A ledger written before then keeps its rows as they
   * are: nothing routes one again (D-016 · ruling 14). ⛔ The row itself never changes.
   */
  'abandoned',
  /**
   * 🔴 **The app stopped while it was still waiting, and the provider holding it is gone** (396).
   *
   * ⛔ **Not `abandoned`, and the difference is load-bearing.** `abandoned` says *the conversation
   * ended underneath it*; this says *the conversation is still there and the request is not*. A
   * parent told `abandoned` would reasonably conclude its child had gone away, which is exactly the
   * wrong thing to do about a conversation it can resume and ask again.
   *
   * ⚠️ **Written by ONE writer** — `SessionStore.settleStrandedRequests`, at host construction,
   * which is the only moment at which *nothing is running* is a fact rather than a hope. ⛔ It is
   * never derived from a timeout: *a timeout decides that silence means failure after N seconds — a
   * guess dressed as a fact* (`396` §4).
   */
  'stranded',
  /**
   * 🔴 **Somebody stopped the work this was raised in, and the conversation is still there** (397).
   *
   * ⛔ **ONE producer, and naming it is the whole point.** `RuntimeHost.askTheWorkToStop` is the
   * only path to `SessionHandle.interrupt()`, both adapters call `settleRequests()` on the line
   * after `requestInterrupt()`, and `RequestBroker.settleAll` safe-rejects every open card. ⚠️ It is
   * the app's own act and no provider can produce it — the same property {@link stranded} has, for
   * the opposite reason.
   *
   * ## ⛔ Why it is none of the other endings
   *
   *  - **not `rejected`** — a rejection is somebody DECIDING. Nobody decided: `settleAll` sends the
   *    protocol-safe default because the socket needs an answer, and calling that a decision is
   *    HO-005 Q2 in the ledger (*"an agent answering another agent's permission prompt is the kill
   *    switch with extra steps"*), written down after the fact.
   *  - **not `withdrawn`** — the provider did not clear it; this app killed it.
   *  - **not `abandoned`** — the conversation did not end. It is idle, it is resumable, and asking
   *    it again is exactly the right thing to do. ⚑ **An act that BOTH stops the turn and ends the
   *    conversation still gives `abandoned`**, because the ending is the fact that governs what a
   *    reader should do next (`end_agent`, until D-017, recorded the ask and never wrote this
   *    ending).
   *  - **not `stranded`** — the app did not stop. Reporting a restart that never happened would send
   *    a reader looking for a crash.
   *
   * ## ⚠️ It says WHAT happened and never WHO, and that is `395`'s ruling rather than an omission
   *
   * ⛔ **`HowWorkStopped` is about the work; `WhoStoppedIt` is about a gesture, and folding them
   * into one vocabulary is how *"it was stopped"* comes to imply *"a person did it"*** — the false
   * sentence `395` spent a dispatch removing. ⚑ The actor is on {@link WorkInterruptedEvent}, at the
   * ordinal immediately before the row this state is folded from: **one row over, not one ledger
   * over**, and written in the same synchronous stretch so nothing can come between them.
   */
  'interrupted',
  /**
   * 🔴 **The work this question was raised about was taken back, so there is nothing left to
   * decide** (591, HO-082 §2.2).
   *
   * ⛔ **Folded from the take-back itself.** A giver taking a piece back writes `work_taken_back`
   * into the owner's ledger — the asker's own, since a question about a piece is asked by the
   * conversation holding it — and {@link deriveRoutedRequests} ends every still-open request that
   * names that piece. ⚑ **Until `591` nothing ended them at all**, and the routing row read `open` for
   * ever — a queue row a person could never clear, about work that no longer existed; from `591` to
   * D-016 the door wrote one ending row per request, and since D-016 the one row does it.
   *
   * ## ⛔ Why it is none of the other endings
   *
   *  - **not `withdrawn`** — that one is the PROVIDER clearing its own card (`request_resolved`,
   *    `051`), or the asker taking its own question back. Nothing like that happened here, and a
   *    reader told `withdrawn` would reasonably conclude the asker retracted its own question. ⚡ The
   *    qualifier in this word is which thing was withdrawn, and it is there because the plain word
   *    was taken by the other one.
   *  - **not `rejected`** — a rejection is somebody declining to ANSWER, and the giver did not
   *    decline; it took the work away. ⚠️ Folding the two would tell a worker its question was
   *    considered and refused, which is a claim about a decision nobody made — `395`'s ruling.
   *  - **not `interrupted`** — that word means the turn was stopped and the card went with it.
   *    ⛔ Here the turn is untouched, the worker may still be mid-call, and
   *    {@link RequestState.interrupted}'s own sentence — *there is no longer a request on the other
   *    side to receive anything* — is false.
   *  - **not `abandoned`** — the conversation did not end. It is there, and it is told.
   *
   * ⚠️ **It says WHAT happened and never WHO**, which is `397`'s rule at this venue: the actor is
   * on the take-back row itself (`WorkTakenBackEvent.by`).
   */
  'work-withdrawn',
  /**
   * 🔴 **D-016 · the work this question was raised about was closed by its giver, so there is
   * nothing left to decide.**
   *
   * ⛔ **Folded from the close itself**, as `work-withdrawn` is from a take-back: the giver's
   * close writes `work_closed` into the owner's ledger — the asker's own — and
   * {@link deriveRoutedRequests} ends every still-open request that names that piece.
   *
   * ⚠️ **Not `work-withdrawn`**: nothing was taken back. Taking a piece back says its owner no longer
   * owes it; closing it says the work itself is ended by the one that gave it, and a reader told
   * *taken back* would look for the work to be given again.
   *
   * ⚠️ **It says WHAT happened and never WHO**, `work-withdrawn`'s rule: the actor is on the close
   * row itself (`WorkClosedEvent.by`).
   */
  'work-closed',
  /**
   * The work it was about was handed back (`work_replied`), so nothing is left for an answer to
   * decide. ⚑ It says what happened and never who: the reply row names its owner.
   */
  'work-replied',
  /**
   * 🔴 **D-009 · F012 — the conversation it was addressed to ended without answering it**
   * (ruling 5). ⛔ Not `abandoned`, which is the ASKER's conversation ending: this one is still
   * there, and it is told. ⚑ One producer, `question_recipient_ended`; a quit writes none.
   */
  'recipient-ended',
  'forwarding-retired', // a passed-up copy left open: nothing passes questions up
] as const
